// Synthetic AgentSphere demo data through the REAL API (validation, tenancy, audit all apply). Usage: API_URL=http://localhost:4000 npm run seed
// Fixed demo logins (synthetic *.example.test addresses). Re-runnable: existing users log in instead of signing up.
const API = (process.env.API_URL ?? 'http://localhost:4000') + '/api/v1';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Demo-Passw0rd-2026!';
async function call<T = any>(path: string, method: string, token?: string, body?: unknown, ok404 = false): Promise<T> {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok && !ok404) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j.error ?? j)}`);
  return r.ok ? j.data : (null as T);
}
async function user(email: string, name: string, orgName: string) {
  const s = await call('/auth/signup', 'POST', undefined, { email, password: PASSWORD, name, orgName }, true);
  if (s) return { token: s.accessToken as string, orgId: s.organization.id as string, fresh: true };
  const l = await call('/auth/login', 'POST', undefined, { email, password: PASSWORD });
  return { token: l.accessToken as string, orgId: '', fresh: false };
}
async function tenant(slug: string, orgName: string) {
  const owner = await user(`owner@${slug}.example.test`, 'Olivia Owner', orgName);
  if (!owner.fresh) { console.log(`${orgName} already seeded`); return; }
  const o = owner.orgId; const t = owner.token; const team: Record<string, string> = {};
  for (const [role, name] of [['ai_builder', 'Bilal Builder'], ['operator', 'Opal Operator'], ['auditor', 'Aditi Auditor']] as const) {
    const email = `${role.split('_')[0]}@${slug}.example.test`;
    const inv = await call(`/orgs/${o}/invitations`, 'POST', t, { email, role });
    const u = await user(email, name, `${name} sandbox`);
    await call('/invitations/accept', 'POST', u.token, { token: inv.token }); team[role] = u.token;
  }
  const kb = await call(`/orgs/${o}/tools`, 'POST', t, { name: 'kb_search', handler: 'kb_search' });
  const wx = await call(`/orgs/${o}/tools`, 'POST', t, { name: 'weather_lookup', handler: 'weather_lookup' });
  const em = await call(`/orgs/${o}/tools`, 'POST', t, { name: 'send_email', handler: 'send_email' });
  await call(`/orgs/${o}/knowledge`, 'POST', t, { name: 'Refund policy', filename: 'refunds.md', mimeType: 'text/markdown', content: `# Refunds\n${orgName} customers can request a refund within 30 days of purchase. Refunds are paid to the original card within 5 business days.` });
  await call(`/orgs/${o}/knowledge`, 'POST', t, { name: 'Support hours', filename: 'hours.txt', mimeType: 'text/plain', content: 'Support office hours are 9 to 5 on weekdays. Weekend support is email only.' });
  const ag = await call(`/orgs/${o}/agents`, 'POST', team.ai_builder, { name: 'Support Agent', description: 'Answers policy questions', toolIds: [kb.id, wx.id, em.id], maxSteps: 5, runBudgetCents: 50,
    workflow: [{ type: 'retrieve', config: {} }, { type: 'model', config: {} }, { type: 'tool', config: {} }, { type: 'approval', config: { for: 'write tools' } }] });
  const pv = await call(`/orgs/${o}/agents/${ag.id}/prompts`, 'POST', team.ai_builder, { systemPrompt: 'You are a concise support agent. Use only the provided documents.', changeNote: 'initial' });
  await call(`/prompts/${pv.id}/approve`.replace(/^/, `/orgs/${o}`), 'POST', t);
  await call(`/orgs/${o}/prompts/${pv.id}/activate`, 'POST', team.ai_builder);
  await call(`/orgs/${o}/executions`, 'POST', team.operator, { agentId: ag.id, input: 'What is the refund policy?' });
  await call(`/orgs/${o}/executions`, 'POST', team.operator, { agentId: ag.id, input: 'use send_email with {"to":"customer@demo.example.test","subject":"Refund","body":"Your refund is on its way"}' });
  console.log(`seeded ${orgName}`);
}
await tenant('acme', 'Acme Support');
await tenant('globex', 'Globex Helpdesk');
console.log(`Demo password for all users: ${PASSWORD}`);
export {};
