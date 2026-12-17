import type { RequestHandler } from 'express';
import client from 'prom-client';
import { config } from '../config';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });
const total = new client.Counter({ name: 'http_requests_total', help: 'HTTP requests', labelNames: ['method', 'route', 'status'], registers: [registry] });
const duration = new client.Histogram({ name: 'http_request_duration_seconds', help: 'HTTP latency', labelNames: ['method', 'route'], buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5], registers: [registry] });
export const versionConflicts = new client.Counter({ name: 'task_version_conflicts_total', help: '409 version conflicts on task updates', registers: [registry] });

export const metricsMiddleware: RequestHandler = (req, res, next) => {
  const end = duration.startTimer();
  res.on('finish', () => {
    const route = (req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');
    total.inc({ method: req.method, route, status: String(res.statusCode) });
    end({ method: req.method, route });
  });
  next();
};
export const metricsHandler: RequestHandler = async (req, res) => {
  if (config.METRICS_TOKEN && req.header('authorization') !== `Bearer ${config.METRICS_TOKEN}`) { res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Metrics token required' } }); return; }
  res.type(registry.contentType).send(await registry.metrics());
};

export const aiRequests = new client.Counter({ name: 'ai_requests_total', help: 'AI requests by kind and outcome', labelNames: ['kind', 'status'], registers: [registry] });
export const aiLatency = new client.Histogram({ name: 'ai_request_duration_seconds', help: 'AI request latency', labelNames: ['kind'], buckets: [0.05, 0.25, 1, 3, 10, 30], registers: [registry] });
export const aiTokens = new client.Counter({ name: 'ai_tokens_total', help: 'Tokens used (provider-reported or approximated)', labelNames: ['direction'], registers: [registry] });
export const aiToolCalls = new client.Counter({ name: 'ai_tool_calls_total', help: 'Agent tool executions / blocks', labelNames: ['tool', 'outcome'], registers: [registry] });
export const aiFallbacks = new client.Counter({ name: 'ai_fallback_total', help: 'Chat calls served by the fallback provider', registers: [registry] });
export const aiBudgetBlocked = new client.Counter({ name: 'ai_budget_blocked_total', help: 'AI requests refused because the daily token budget was used up', registers: [registry] });
export const aiRetrievalScore = new client.Histogram({ name: 'ai_retrieval_top_score', help: 'Cosine score of the best retrieved chunk (retrieval quality signal)', buckets: [0, 0.1, 0.2, 0.3, 0.5, 0.7, 0.9, 1], registers: [registry] });
