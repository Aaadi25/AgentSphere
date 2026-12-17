import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { tx } from '../../db/pool';
import { AppError, notFound } from '../../lib/errors';
import { asyncH } from '../../middleware/core';

const TOLERANCE_SECONDS = 300; // reject old/replayed deliveries
const payload = z.object({ id: z.string().min(1).max(100), orgId: z.string().uuid(), taskId: z.string().uuid(), type: z.string().regex(/^[a-z_.]{1,64}$/), data: z.record(z.string(), z.unknown()).default({}) });

export function sign(secret: string, timestamp: string, raw: Buffer | string) { return createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex'); }
function verify(secret: string, ts: string | undefined, sig: string | undefined, raw: Buffer) {
  if (!ts || !sig || !/^\d{10}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > TOLERANCE_SECONDS) return false;
  return timingSafeEqual(Buffer.from(sign(secret, ts, raw), 'hex'), Buffer.from(sig, 'hex'));
}

export const webhookRoutes = Router();
// Inbound signed webhook: X-WS-Timestamp + X-WS-Signature = HMAC-SHA256(secret, "<timestamp>.<raw body>"). Duplicates are ignored.
webhookRoutes.post('/inbound', asyncH(async (req, res) => {
  if (!config.WEBHOOK_SIGNING_SECRET) throw new AppError(503, 'WEBHOOKS_NOT_CONFIGURED', 'Webhooks are not configured');
  const raw: Buffer | undefined = (req as any).rawBody;
  if (!raw || !verify(config.WEBHOOK_SIGNING_SECRET, req.header('x-ws-timestamp'), req.header('x-ws-signature'), raw)) throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid webhook signature');
  const p = payload.safeParse(req.body);
  if (!p.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid webhook payload');
  const e = p.data;
  const duplicate = await tx(async (c) => {
    const task = await c.query('SELECT project_id FROM tasks WHERE org_id=$1 AND id=$2', [e.orgId, e.taskId]);
    if (!task.rowCount) throw notFound('Task');
    const ins = await c.query(`INSERT INTO webhook_events(provider,event_id) VALUES ('inbound',$1) ON CONFLICT DO NOTHING`, [e.id]);
    if (!ins.rowCount) return true; // already processed: acknowledge, do nothing
    await c.query(`INSERT INTO activity_events(org_id,project_id,task_id,type,changes,request_id) VALUES ($1,$2,$3,$4,$5,$6)`, [e.orgId, task.rows[0].project_id, e.taskId, `integration.${e.type}`, JSON.stringify(e.data), req.id]);
    return false;
  });
  res.status(duplicate ? 200 : 202).json({ data: { received: true, duplicate } });
}));
