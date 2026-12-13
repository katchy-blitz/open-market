// The site owner can remove a stall whose owner key was lost, using OPEN_MARKET_ADMIN_KEY.
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18090, B = 'http://127.0.0.1:' + PORT;
const dir = await mkdtemp(join(tmpdir(), 'om-ad-'));
const p = spawn('node', ['tools/serve-all.mjs'], { cwd: root, env: { ...process.env, NO_PROXY: '*', no_proxy: '*', PORT: String(PORT), OPEN_MARKET_DATA_DIR: dir, OPEN_MARKET_ADMIN_KEY: 'secret-admin' } });
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 250)); }
  const mk = await (await fetch(B + '/api/stalls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Lost Key Farm', kind: 'farm', prices: 'Tomatoes 2.40 per kg', location: '1 Test Road, Ikeja, Lagos, Nigeria', description: 'Tomatoes', whatsapp: '+2348012345678' }) })).json();
  assert.equal(mk.ok, true, JSON.stringify(mk));
  const del = (key, id) => fetch(B + '/api/admin/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Key': key }, body: JSON.stringify({ id }) });
  assert.equal((await del('wrong', mk.id)).status, 403);
  const ids = async () => { const j = await (await fetch(B + '/sellers.json')).json(); return (Array.isArray(j) ? j : j.sellers || []).map((x) => x.id); };
  assert.ok((await ids()).includes(mk.id));
  assert.equal((await del('secret-admin', mk.id)).status, 200);
  assert.ok(!(await ids()).includes(mk.id), 'stall removed');
  assert.equal((await del('secret-admin', mk.id)).status, 404);
  console.log('All admin-delete checks passed');
} finally { p.kill(); }
