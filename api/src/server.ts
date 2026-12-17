import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { closeQueues } from './queue/queues';
import { closeRealtime } from './realtime/bus';

const server = createApp().listen(config.PORT, () => logger.info({ port: config.PORT }, 'api listening'));
// graceful shutdown: stop accepting, drain in-flight requests, close pool
const shutdown = (sig: string) => {
  logger.info({ sig }, 'shutting down');
  server.close(async () => { await closeQueues(); await closeRealtime(); await pool.end().catch(() => {}); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
