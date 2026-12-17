import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ZodError, type ZodTypeAny, z } from 'zod';
import { config } from '../config';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import { logger } from '../lib/logger';
import { pool } from '../db/pool';
import { versionConflicts } from '../lib/metrics';
import { can, type Permission, type Role } from '../domain/rbac';

export interface AuthCtx { userId: string; sessionId: string; isPlatformAdmin: boolean }
declare module 'express-serve-static-core' {
  interface Request { id: string; auth?: AuthCtx; member?: { orgId: string; role: Role } }
}

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
};

export const authenticate: RequestHandler = (req, _res, next) => {
  const h = req.header('authorization');
  if (!h?.startsWith('Bearer ')) return next(unauthorized());
  try {
    const p = jwt.verify(h.slice(7), config.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    req.auth = { userId: String(p.sub), sessionId: String(p.sid), isPlatformAdmin: p.adm === true };
    next();
  } catch { next(unauthorized('Invalid or expired token')); }
};

/** Tenant gate: loads the caller's membership for :orgId. Non-members get 404 (no existence leak). */
export const requireMember: RequestHandler = async (req, _res, next) => {
  try {
    const orgId = z.string().uuid().safeParse(req.params.orgId);
    if (!orgId.success) return next(new AppError(404, 'NOT_FOUND', 'Organization not found'));
    const r = await pool.query('SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2', [orgId.data, req.auth!.userId]);
    if (!r.rowCount) {
      await pool.query(`INSERT INTO audit_logs(org_id,actor_id,action,outcome,request_id,ip,metadata) VALUES ($1,$2,'tenant.access','denied',$3,$4,$5)`,
        [orgId.data, req.auth!.userId, req.id, req.ip, { path: req.path }]).catch(() => {});
      return next(new AppError(404, 'NOT_FOUND', 'Organization not found'));
    }
    req.member = { orgId: orgId.data, role: r.rows[0].role };
    next();
  } catch (e) { next(e); }
};

export const requirePermission = (p: Permission): RequestHandler => (req, _res, next) =>
  can(req.member!.role, p) ? next() : next(forbidden());

export const validate = <S extends ZodTypeAny>(schema: S, where: 'body' | 'query' | 'params' = 'body'): RequestHandler => (req, _res, next) => {
  const r = schema.safeParse(req[where]);
  if (!r.success) return next(new AppError(400, 'VALIDATION_ERROR', 'Invalid request', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
  (req as any)[`valid_${where}`] = r.data; next();
};
export const body = <T>(req: Request) => (req as any).valid_body as T;
export const query = <T>(req: Request) => (req as any).valid_query as T;

export const asyncH = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res, next) => { fn(req, res).catch(next); };

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found'));

export const errorHandler = (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  let status = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', details: unknown;
  if (err instanceof AppError) ({ status, code, message, details } = err);
  else if (err instanceof ZodError) { status = 400; code = 'VALIDATION_ERROR'; message = 'Invalid request'; }
  else if ((err as any)?.type === 'entity.parse.failed') { status = 400; code = 'VALIDATION_ERROR'; message = 'Malformed JSON body'; }
  else if ((err as any)?.code === '23514') { status = 422; code = 'RULE_VIOLATION'; message = 'The change violates a business rule'; }
  else if ((err as any)?.code === '23503') { status = 422; code = 'INVALID_REFERENCE'; message = 'A referenced record does not exist in this organization'; }
  if (code === 'VERSION_CONFLICT') versionConflicts.inc();
  if (status >= 500) logger.error({ err, requestId: req.id }, 'unhandled error'); // stack stays in logs, never in the response
  res.status(status).json({ error: { code, message, details, requestId: req.id } });
};
