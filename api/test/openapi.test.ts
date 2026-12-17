import fs from 'node:fs';
import SwaggerParser from '@apidevtools/swagger-parser';
import YAML from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { SPEC_PATH } from '../src/docs';
import { api, auth, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());
const spec = YAML.parse(fs.readFileSync(SPEC_PATH, 'utf8'));

describe('OpenAPI documentation', () => {
  it('is a valid OpenAPI document', async () => { await expect(SwaggerParser.validate(structuredClone(spec))).resolves.toBeTruthy(); });
  it('is served at /api/docs/openapi.json', async () => {
    const r = await api().get('/api/docs/openapi.json'); expect(r.status).toBe(200); expect(r.body.info.title).toBe('AgentSphere API');
    expect((await api().get('/api/docs/')).status).toBe(200);
  });
  it('every documented operation exists on the server (docs match the implementation)', async () => {
    const o = await signup('Contract Org'); const missing: string[] = [];
    for (const [path, item] of Object.entries<any>(spec.paths)) {
      if (path.endsWith('/events')) continue; // SSE: covered by realtime tests
      for (const method of Object.keys(item)) {
        const url = path.replace('{orgId}', o.orgId).replace('{report}', 'workload').replace(/\{id\}$/, path.includes('failed-jobs') ? '1' : '00000000-0000-4000-8000-000000000000').replace(/\{\w+\}/g, '00000000-0000-4000-8000-000000000000');
        const r = await (api() as any)[method](url).set(auth(o.token)).send(['post', 'patch', 'put'].includes(method) ? {} : undefined);
        if (r.body?.error?.message === 'Route not found' || r.status === 405) missing.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });
  it('documents the error envelope and optimistic locking', () => {
    expect(spec.components.responses.VersionConflict).toBeDefined();
    expect(spec.paths['/api/v1/orgs/{orgId}/tasks/{taskId}'].patch.responses['409']).toBeDefined();
    expect(spec.components.schemas.TaskUpdate.required).toContain('version');
  });
});
