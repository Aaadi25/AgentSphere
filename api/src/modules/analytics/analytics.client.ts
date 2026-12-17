import { config } from '../../config';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';

const TIMEOUT_MS = 5000;
const ATTEMPTS = 2; // analytics calls are pure computations (no side effects), so one retry is safe

/** Calls the FastAPI service with a timeout. Retries only network errors/timeouts/5xx; never 4xx. */
export async function callAnalytics(path: string, payload: unknown, requestId: string): Promise<unknown> {
  if (!config.ANALYTICS_SERVICE_TOKEN) throw new AppError(503, 'ANALYTICS_UNAVAILABLE', 'Analytics service is not configured');
  let lastErr: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`${config.ANALYTICS_SERVICE_URL}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-service-token': config.ANALYTICS_SERVICE_TOKEN, 'x-request-id': requestId },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      if (res.status < 500) throw new AppError(502, 'ANALYTICS_REJECTED', 'Analytics service rejected the request'); // our bug, do not retry
      lastErr = new Error(`analytics responded ${res.status}`);
    } catch (e) {
      if (e instanceof AppError) throw e;
      lastErr = e;
    }
    logger.warn({ attempt, requestId, err: String(lastErr) }, 'analytics call failed');
  }
  throw new AppError(503, 'ANALYTICS_UNAVAILABLE', 'Analytics service is temporarily unavailable');
}
