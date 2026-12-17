import { Router } from 'express';
import { asyncH, body, query, requirePermission, validate } from '../../middleware/core';
import { createProjectSchema, listQuerySchema, projectsService as s } from './projects.service';

export const projectsRoutes = Router({ mergeParams: true });
projectsRoutes.post('/', requirePermission('project:write'), validate(createProjectSchema), asyncH(async (req, res) => {
  res.status(201).json({ data: await s.create(req.member!.orgId, req.auth!.userId, body(req)) });
}));
projectsRoutes.get('/', requirePermission('project:read'), validate(listQuerySchema, 'query'), asyncH(async (req, res) => {
  res.json(await s.list(req.member!.orgId, query(req)));
}));
projectsRoutes.get('/:projectId', requirePermission('project:read'), asyncH(async (req, res) => {
  res.json({ data: await s.get(req.member!.orgId, String(req.params.projectId)) });
}));
