import { Router } from 'express';
import { asyncH, body, query, requirePermission, validate } from '../../middleware/core';
import { commentSchema, createTaskSchema, listTasksSchema, tasksService as s, updateTaskSchema } from './tasks.service';

export const tasksRoutes = Router({ mergeParams: true });
const actor = (req: any) => ({ userId: req.auth.userId, role: req.member.role, requestId: req.id });
const tid = (req: any) => String(req.params.taskId);

tasksRoutes.post('/', requirePermission('task:create'), validate(createTaskSchema), asyncH(async (req, res) => {
  res.status(201).json({ data: await s.create(req.member!.orgId, actor(req), body(req)) });
}));
tasksRoutes.get('/', requirePermission('task:read'), validate(listTasksSchema, 'query'), asyncH(async (req, res) => { res.json(await s.list(req.member!.orgId, query(req))); }));
tasksRoutes.get('/:taskId', requirePermission('task:read'), asyncH(async (req, res) => { res.json({ data: await s.get(req.member!.orgId, tid(req)) }); }));
tasksRoutes.patch('/:taskId', validate(updateTaskSchema), asyncH(async (req, res) => {
  res.json({ data: await s.update(req.member!.orgId, tid(req), actor(req), body(req)) });
}));
tasksRoutes.get('/:taskId/activity', requirePermission('task:read'), asyncH(async (req, res) => { res.json(await s.activity(req.member!.orgId, tid(req))); }));
tasksRoutes.get('/:taskId/comments', requirePermission('task:read'), asyncH(async (req, res) => { res.json(await s.comments(req.member!.orgId, tid(req))); }));
tasksRoutes.post('/:taskId/comments', requirePermission('comment:create'), validate(commentSchema), asyncH(async (req, res) => {
  res.status(201).json({ data: await s.addComment(req.member!.orgId, tid(req), actor(req), body<{ body: string }>(req).body) });
}));
