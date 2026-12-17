import { Router } from 'express';
import { asyncH, body, requirePermission, validate } from '../../middleware/core';
import { milestoneSchema, milestoneService as s } from './milestones.service';

export const milestoneRoutes = Router({ mergeParams: true });
milestoneRoutes.get('/projects/:projectId/milestones', requirePermission('project:read'), asyncH(async (req, res) => { res.json({ data: await s.list(req.member!.orgId, String(req.params.projectId)) }); }));
milestoneRoutes.post('/projects/:projectId/milestones', requirePermission('project:write'), validate(milestoneSchema), asyncH(async (req, res) => { res.status(201).json({ data: await s.create(req.member!.orgId, String(req.params.projectId), body(req)) }); }));
milestoneRoutes.post('/milestones/:id/complete', requirePermission('project:write'), asyncH(async (req, res) => { res.json({ data: await s.complete(req.member!.orgId, String(req.params.id)) }); }));
