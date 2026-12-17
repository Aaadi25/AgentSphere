import { Router } from 'express';
import { asyncH, authenticate, body, requirePermission, validate } from '../../middleware/core';
import { acceptSchema, createInviteSchema, invitationsService as s } from './invitations.service';

export const orgInvitationRoutes = Router({ mergeParams: true });
orgInvitationRoutes.post('/', requirePermission('member:manage'), validate(createInviteSchema), asyncH(async (req, res) => { res.status(201).json({ data: await s.create(req.member!.orgId, req.auth!.userId, body(req)) }); }));
orgInvitationRoutes.get('/', requirePermission('member:manage'), asyncH(async (req, res) => { res.json({ data: await s.list(req.member!.orgId) }); }));
orgInvitationRoutes.delete('/:id', requirePermission('member:manage'), asyncH(async (req, res) => { await s.revoke(req.member!.orgId, String(req.params.id)); res.status(204).end(); }));

export const acceptInvitationRoutes = Router();
acceptInvitationRoutes.post('/accept', authenticate, validate(acceptSchema), asyncH(async (req, res) => { res.json({ data: await s.accept(req.auth!.userId, body<{ token: string }>(req).token) }); }));
