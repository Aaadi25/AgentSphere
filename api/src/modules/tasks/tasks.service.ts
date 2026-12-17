import { z } from 'zod';
import { onCommit, pool, tx } from '../../db/pool';
import { publishOrgEvent } from '../../realtime/bus';
import { applyRules } from '../../workflow/engine';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors';
import { can, type Role } from '../../domain/rbac';
import { canTransition, TASK_STATUSES, type TaskStatus } from '../../domain/taskStatus';
import { tasksRepo } from './tasks.repo';
import { scheduleIndex } from '../ai/indexer';

const uuid = z.string().uuid();
export const createTaskSchema = z.object({
  projectId: uuid, milestoneId: uuid.optional(), parentTaskId: uuid.optional(),
  title: z.string().trim().min(1).max(300), description: z.string().max(20000).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(), assigneeId: uuid.optional(), dueDate: z.string().date().optional(),
});
export const updateTaskSchema = z.object({
  version: z.number().int().min(1, 'version is required: send the version you last read'),
  title: z.string().trim().min(1).max(300).optional(), description: z.string().max(20000).optional(),
  status: z.enum(TASK_STATUSES).optional(), priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  assigneeId: uuid.nullable().optional(), dueDate: z.string().date().nullable().optional(), milestoneId: uuid.nullable().optional(),
}).strict();
export const listTasksSchema = z.object({
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20),
  projectId: uuid.optional(), status: z.enum(TASK_STATUSES).optional(), assigneeId: uuid.optional(), q: z.string().max(100).optional(),
});
export const commentSchema = z.object({ body: z.string().trim().min(1).max(10000) });

type Actor = { userId: string; role: Role; requestId?: string };
const COLUMN: Record<string, string> = { title: 'title', description: 'description', status: 'status', priority: 'priority', assigneeId: 'assignee_id', dueDate: 'due_date', milestoneId: 'milestone_id' };
const norm = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null);

export const tasksService = {
  async create(orgId: string, a: Actor, input: z.infer<typeof createTaskSchema>, client?: import('pg').PoolClient) {
    const run = async (c: import('pg').PoolClient) => {
      if (input.parentTaskId) {
        const parent = await tasksRepo.get(c, orgId, input.parentTaskId);
        if (!parent || parent.project_id !== input.projectId) throw new AppError(422, 'INVALID_PARENT', 'Parent task must exist in the same project');
        if (parent.parent_task_id) throw new AppError(422, 'INVALID_PARENT', 'Subtasks cannot be nested more than one level deep');
      }
      let t;
      try { t = await tasksRepo.insert(c, orgId, { ...input, createdBy: a.userId }); }
      catch (e: any) { if (e.code === '23503') throw new AppError(422, 'INVALID_REFERENCE', 'Project, milestone, parent task or assignee not found in this organization'); throw e; }
      await tasksRepo.addActivity(c, { orgId, projectId: t.project_id, taskId: t.id, actorId: a.userId, type: 'task.created', version: t.version, changes: { title: input.title }, requestId: a.requestId });
      if (t.assignee_id && t.assignee_id !== a.userId)
        await tasksRepo.notifyOnce(c, { orgId, userId: t.assignee_id, type: 'task.assigned', dedupeKey: `task:${t.id}:v${t.version}:assigned`, payload: { taskId: t.id, title: t.title } });
      t = await applyRules(c, orgId, t, 'task.created');
      onCommit(c, () => publishOrgEvent(orgId, { type: 'task.created', taskId: t.id, projectId: t.project_id, version: t.version }));
      onCommit(c, () => scheduleIndex(orgId, 'task', t.id));
      return t;
    };
    return client ? run(client) : tx(run); // an AI agent step passes its own transaction so claim + write are atomic
  },

  async get(orgId: string, id: string) {
    const t = uuid.safeParse(id).success ? await tasksRepo.get(pool, orgId, id) : null;
    if (!t) throw notFound('Task');
    return t;
  },

  async list(orgId: string, q: z.infer<typeof listTasksSchema>) {
    const { rows, total } = await tasksRepo.list(pool, orgId, q, q.limit, (q.page - 1) * q.limit);
    return { data: rows, meta: { page: q.page, limit: q.limit, total } };
  },

  /** Capstone: optimistic-concurrency update. Task row, activity event and notifications commit atomically. */
  async update(orgId: string, taskId: string, a: Actor, input: z.infer<typeof updateTaskSchema>) {
    if (!uuid.safeParse(taskId).success) throw notFound('Task');
    return tx(async (c) => {
      const cur = await tasksRepo.get(c, orgId, taskId);
      if (!cur) throw notFound('Task');
      const mayEditAny = can(a.role, 'task:update_any');
      const mayEditOwn = can(a.role, 'task:update_own') && (cur.assignee_id === a.userId || cur.created_by === a.userId);
      if (!mayEditAny && !mayEditOwn) throw forbidden();
      if (input.assigneeId !== undefined && !mayEditAny) throw forbidden('Only project managers and owners can reassign tasks');
      if (input.version !== cur.version) throw conflict('VERSION_CONFLICT', 'This task was modified by someone else. Reload and re-apply your changes.', { currentVersion: cur.version, current: cur });

      const set: Record<string, unknown> = {}; const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const [k, col] of Object.entries(COLUMN)) {
        const next = (input as any)[k]; if (next === undefined) continue;
        const prev = norm(cur[col]);
        if (prev !== next) { set[col] = next; changes[k] = { from: prev, to: next }; }
      }
      if (!Object.keys(set).length) return cur; // no-op: no version bump, no noise in the timeline
      if (set.status && !canTransition(cur.status as TaskStatus, set.status as TaskStatus))
        throw new AppError(422, 'INVALID_TRANSITION', `Cannot move a task from ${cur.status} to ${set.status}`);

      let upd;
      try { upd = await tasksRepo.updateIfVersion(c, orgId, taskId, input.version, set); }
      catch (e: any) { if (e.code === '23503') throw new AppError(422, 'INVALID_REFERENCE', 'Assignee or milestone not found in this organization'); throw e; }
      if (!upd) { // lost the race between our read and write
        const now = await tasksRepo.get(c, orgId, taskId);
        throw conflict('VERSION_CONFLICT', 'This task was modified by someone else. Reload and re-apply your changes.', { currentVersion: now?.version, current: now });
      }
      await tasksRepo.addActivity(c, { orgId, projectId: upd.project_id, taskId, actorId: a.userId, type: 'task.updated', version: upd.version, changes, requestId: a.requestId });
      if (changes.assigneeId && upd.assignee_id && upd.assignee_id !== a.userId)
        await tasksRepo.notifyOnce(c, { orgId, userId: upd.assignee_id, type: 'task.assigned', dedupeKey: `task:${taskId}:v${upd.version}:assigned`, payload: { taskId, title: upd.title } });
      if (changes.status?.to === 'done' && upd.created_by !== a.userId)
        await tasksRepo.notifyOnce(c, { orgId, userId: upd.created_by, type: 'task.completed', dedupeKey: `task:${taskId}:v${upd.version}:done`, payload: { taskId, title: upd.title } });
      let final = upd;
      if (changes.status) final = await applyRules(c, orgId, final, 'task.status_changed');
      if (changes.assigneeId) final = await applyRules(c, orgId, final, 'task.assigned');
      onCommit(c, () => publishOrgEvent(orgId, { type: 'task.updated', taskId, projectId: final.project_id, version: final.version, fields: Object.keys(changes) }));
      onCommit(c, () => scheduleIndex(orgId, 'task', taskId));
      return final;
    });
  },

  async activity(orgId: string, taskId: string, page = 1, limit = 50) {
    await this.get(orgId, taskId);
    return { data: await tasksRepo.activity(pool, orgId, taskId, limit, (page - 1) * limit) };
  },
  async addComment(orgId: string, taskId: string, a: Actor, text: string) {
    return tx(async (c) => {
      const t = uuid.safeParse(taskId).success ? await tasksRepo.get(c, orgId, taskId) : null;
      if (!t) throw notFound('Task');
      const cm = await tasksRepo.addComment(c, orgId, taskId, a.userId, text);
      await tasksRepo.addActivity(c, { orgId, projectId: t.project_id, taskId, actorId: a.userId, type: 'comment.created', version: null, changes: { commentId: cm.id }, requestId: a.requestId });
      onCommit(c, () => publishOrgEvent(orgId, { type: 'comment.created', taskId, projectId: t.project_id }));
      onCommit(c, () => scheduleIndex(orgId, 'comment', cm.id));
      return cm;
    });
  },
  async comments(orgId: string, taskId: string) { await this.get(orgId, taskId); return { data: await tasksRepo.comments(pool, orgId, taskId) }; },
};
