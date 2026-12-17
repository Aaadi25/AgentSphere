import { Router } from 'express';
import { subscribeOrg } from './bus';

export const eventsRoutes = Router({ mergeParams: true });
// Server-Sent Events, scoped to the caller's org (requireMember already ran). Per-user events are filtered by userId.
eventsRoutes.get('/', (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write(': connected\n\n');
  const me = req.auth!.userId;
  const off = subscribeOrg(req.member!.orgId, (e) => {
    if (e.userId && e.userId !== me) return; // never leak another user's notification
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  });
  const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => { clearInterval(beat); off(); });
});
