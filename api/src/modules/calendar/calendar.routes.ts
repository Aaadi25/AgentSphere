import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { asyncH, query, requirePermission, validate } from '../../middleware/core';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line: string) { // RFC 5545: lines are limited to 75 octets, continuation lines start with a space
  const out: string[] = []; let cur = '';
  for (const ch of line) { if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch; }
  out.push(cur); return out.join('\r\n');
}
const schema = z.object({ projectId: z.string().uuid().optional() });
export const calendarRoutes = Router({ mergeParams: true });
// iCalendar feed of open tasks with due dates; subscribe from Google/Apple/Outlook. Real, standards-based calendar integration.
calendarRoutes.get('/calendar.ics', requirePermission('task:read'), validate(schema, 'query'), asyncH(async (req, res) => {
  const { projectId } = query<z.infer<typeof schema>>(req); const p: unknown[] = [req.member!.orgId]; let w = `org_id=$1 AND due_date IS NOT NULL AND status NOT IN ('done','cancelled')`;
  if (projectId) { p.push(projectId); w += ' AND project_id=$2'; }
  const rows = (await pool.query(`SELECT id,title,description,status,priority,to_char(due_date,'YYYYMMDD') AS d, to_char(due_date + 1,'YYYYMMDD') AS d2, updated_at FROM tasks WHERE ${w} ORDER BY due_date LIMIT 2000`, p)).rows;
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//App//Tasks//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:App tasks'];
  for (const t of rows) lines.push('BEGIN:VEVENT', `UID:${t.id}@app`, `DTSTAMP:${stamp(t.updated_at)}`, `DTSTART;VALUE=DATE:${t.d}`, `DTEND;VALUE=DATE:${t.d2}`,
    `SUMMARY:${esc(t.title)}`, `DESCRIPTION:${esc(`${t.status} / ${t.priority}\n${t.description ?? ''}`.slice(0, 500))}`, 'END:VEVENT');
  lines.push('END:VCALENDAR');
  res.type('text/calendar; charset=utf-8').set('content-disposition', 'inline; filename="app.ics"').send(lines.map(fold).join('\r\n') + '\r\n');
}));
