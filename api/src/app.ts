import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { config } from './config';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { authenticate, errorHandler, notFoundHandler, requestId, requireMember } from './middleware/core';
import { authRoutes } from './modules/auth/auth.routes';
import { projectsRoutes } from './modules/projects/projects.routes';
import { tasksRoutes } from './modules/tasks/tasks.routes';
import { acceptInvitationRoutes, orgInvitationRoutes } from './modules/invitations/invitations.routes';
import { membersRoutes, teamsRoutes } from './modules/teams/teams.routes';
import { milestoneRoutes } from './modules/milestones/milestones.routes';
import { notificationRoutes } from './modules/notifications/notifications.routes';
import { auditRoutes } from './modules/audit/audit.routes';
import { analyticsRoutes } from './modules/analytics/analytics.routes';
import { workflowRoutes } from './modules/workflow/workflow.routes';
import { attachmentRoutes } from './modules/attachments/attachments.routes';
import { calendarRoutes } from './modules/calendar/calendar.routes';
import { webhookRoutes } from './modules/webhooks/webhooks.routes';
import { adminRoutes } from './modules/admin/admin.routes';
import { eventsRoutes } from './realtime/events.routes';
import { metricsHandler, metricsMiddleware } from './lib/metrics';
import { docsRouter } from './docs';
import { aiRoutes } from './modules/ai/ai.routes';
import { agentApiRoutes, agentsphereRoutes } from './modules/agentsphere/routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as any).id, customProps: (req) => ({ requestId: (req as any).id }) }));
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGIN.split(','), credentials: true }));
  app.use(metricsMiddleware);
  // keep the raw body for webhook signature verification (HMAC is computed over the exact bytes received)
  app.use(express.json({ limit: '100kb', verify: (req, _res, buf) => { if (req.url?.startsWith('/api/v1/webhooks')) (req as any).rawBody = buf; } }));

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });          // liveness: process is up
  app.get('/ready', async (_req, res) => {                                    // readiness: dependencies reachable
    try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'not_ready' }); }
  });

  app.get('/metrics', metricsHandler);
  app.use('/api/docs', docsRouter);

  const v1 = express.Router();
  v1.use('/auth', authRoutes);
  v1.use('/invitations', acceptInvitationRoutes);
  v1.use('/webhooks', webhookRoutes);
  v1.use('/admin', adminRoutes);
  v1.use('/agent-api', agentApiRoutes);
  const org = express.Router({ mergeParams: true });
  org.use(authenticate, requireMember);
  org.use('/projects', projectsRoutes);
  org.use('/tasks', tasksRoutes);
  org.use('/invitations', orgInvitationRoutes);
  org.use('/teams', teamsRoutes);
  org.use('/members', membersRoutes);
  org.use('/', milestoneRoutes);
  org.use('/notifications', notificationRoutes);
  org.use('/audit-logs', auditRoutes);
  org.use('/analytics', analyticsRoutes);
  org.use('/workflow-rules', workflowRoutes);
  org.use('/events', eventsRoutes);
  org.use('/', attachmentRoutes);
  org.use('/', calendarRoutes);
  org.use('/ai', aiRoutes);
  org.use('/', agentsphereRoutes);
  v1.use('/orgs/:orgId', org);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
