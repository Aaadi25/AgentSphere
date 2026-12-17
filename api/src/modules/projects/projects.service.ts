import { z } from 'zod';
import { pool, tx } from '../../db/pool';
import { conflict, notFound } from '../../lib/errors';
import { projectsRepo } from './projects.repo';

export const createProjectSchema = z.object({
  key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Key must be 2-10 chars, A-Z/0-9, starting with a letter'),
  name: z.string().trim().min(1).max(160),
  description: z.string().max(5000).optional(),
  managerId: z.string().uuid().optional(),
  startDate: z.string().date().optional(),
  dueDate: z.string().date().optional(),
}).refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, { message: 'dueDate must not be before startDate', path: ['dueDate'] });
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'archived']).optional(),
});

export const projectsService = {
  async create(orgId: string, actorId: string, input: z.infer<typeof createProjectSchema>) {
    try {
      return await tx(async (c) => {
        const p = await projectsRepo.create(c, orgId, { ...input, managerId: input.managerId ?? actorId, createdBy: actorId });
        await c.query(`INSERT INTO activity_events(org_id,project_id,actor_id,type) VALUES ($1,$2,$3,'project.created')`, [orgId, p.id, actorId]);
        return p;
      });
    } catch (e: any) {
      if (e.code === '23505') throw conflict('PROJECT_KEY_TAKEN', 'A project with this key already exists in your organization');
      throw e;
    }
  },
  async list(orgId: string, q: z.infer<typeof listQuerySchema>) {
    const { rows, total } = await projectsRepo.list(pool, orgId, q.limit, (q.page - 1) * q.limit, q.status);
    return { data: rows, meta: { page: q.page, limit: q.limit, total } };
  },
  async get(orgId: string, id: string) {
    const p = z.string().uuid().safeParse(id).success ? await projectsRepo.get(pool, orgId, id) : null;
    if (!p) throw notFound('Project');
    return p;
  },
};
