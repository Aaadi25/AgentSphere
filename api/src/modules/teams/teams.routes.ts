import { Router } from 'express';
import { asyncH, body, requirePermission, validate } from '../../middleware/core';
import { teamMemberSchema, teamSchema, teamsService as s } from './teams.service';

export const membersRoutes = Router({ mergeParams: true });
// Same-tenant directory used by assignee pickers and team management (only this org's members, never emails of other orgs).
membersRoutes.get('/', requirePermission('project:read'), asyncH(async (req, res) => { res.json({ data: await s.members(req.member!.orgId) }); }));

export const teamsRoutes = Router({ mergeParams: true });
teamsRoutes.get('/', requirePermission('project:read'), asyncH(async (req, res) => { res.json({ data: await s.list(req.member!.orgId) }); }));
teamsRoutes.post('/', requirePermission('team:write'), validate(teamSchema), asyncH(async (req, res) => { res.status(201).json({ data: await s.create(req.member!.orgId, body<{ name: string }>(req).name) }); }));
teamsRoutes.post('/:teamId/members', requirePermission('team:write'), validate(teamMemberSchema), asyncH(async (req, res) => { await s.addMember(req.member!.orgId, String(req.params.teamId), body<{ userId: string }>(req).userId); res.status(204).end(); }));
teamsRoutes.delete('/:teamId/members/:userId', requirePermission('team:write'), asyncH(async (req, res) => { await s.removeMember(req.member!.orgId, String(req.params.teamId), String(req.params.userId)); res.status(204).end(); }));
