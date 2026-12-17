// Tool registry (MCP-compatible shape: name, description, inputSchema). Only these tools exist; nothing takes a URL, SQL or shell string.
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { can, type Permission, type Role } from '../../domain/rbac';
import { tasksService } from '../tasks/tasks.service';

export interface ToolCtx { orgId: string; userId: string; role: Role; requestId?: string; db?: PoolClient }
export interface Tool { name: string; description: string; access: 'read' | 'write'; permission: Permission; schema: z.ZodType<any>; run(ctx: ToolCtx, args: any): Promise<unknown> }
const uuid = z.string().uuid();

export const TOOLS: Tool[] = [
  { name: 'search_tasks', description: 'Find tasks by words in the title (read-only).', access: 'read', permission: 'task:read',
    schema: z.object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(20).optional() }).strict(),
    async run(c, a) { const r = await (c.db ?? pool).query(`SELECT id,title,status,priority FROM tasks WHERE org_id=$1 AND title ILIKE $2 ORDER BY created_at DESC LIMIT $3`, [c.orgId, `%${a.query.replace(/[%_\\]/g, '\\$&')}%`, a.limit ?? 10]); return { tasks: r.rows }; } },
  { name: 'get_project_summary', description: 'Task counts per status for one project (read-only).', access: 'read', permission: 'project:read',
    schema: z.object({ projectId: uuid }).strict(),
    async run(c, a) { const r = await (c.db ?? pool).query(`SELECT status, count(*)::int AS n FROM tasks WHERE org_id=$1 AND project_id=$2 GROUP BY status`, [c.orgId, a.projectId]); return { byStatus: Object.fromEntries(r.rows.map((x) => [x.status, x.n])) }; } },
  { name: 'create_task', description: 'Create a task in a project (WRITE: requires human approval).', access: 'write', permission: 'task:create',
    schema: z.object({ projectId: uuid, title: z.string().trim().min(1).max(300), priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(), dueDate: z.string().date().optional() }).strict(),
    async run(c, a) { const t = await tasksService.create(c.orgId, { userId: c.userId, role: c.role, requestId: c.requestId }, a, c.db); return { taskId: t.id, title: t.title }; } },
];
export const getTool = (name: string) => TOOLS.find((t) => t.name === name);
export const toolCatalog = () => TOOLS.map((t) => ({ name: t.name, description: t.description, access: t.access, requiredPermission: t.permission, requiresApproval: t.access === 'write', inputSchema: z.toJSONSchema(t.schema) }));
export const mayUse = (role: Role, t: Tool) => can(role, t.permission);
