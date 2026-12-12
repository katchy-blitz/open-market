// Proves stalls survive a restart that wipes the data folder, using a pretend GitHub (no real account or token).
// Run: node tests/persist.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let stored = null, sha = 0, puts = 0; const BIG = 1000; // pretend files over 1 KB are 'too big' for the contents answer, like GitHub's 1 MB
const gh = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); res.end('{}'); return; }
  if (req.method === 'GET' && req.url.includes('/git/blobs/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ sha: 's' + sha, content: stored, encoding: 'base64' })); return; }
  if (req.method === 'GET') { if (!stored) { res.writeHead(404); res.end('{}'); return; } res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(stored.length > BIG ? { sha: 's' + sha, content: '', encoding: 'none' } : { sha: 's' + sha, content: stored })); return; }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = JSON.parse(b); if (stored && j.sha !== 's' + sha) { res.writeHead(409); res.end('{}'); return; } stored = j.content; sha++; puts++; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content: { sha: 's' + sha } })); });
});
await new Promise((r) => gh.listen(0, '127.0.0.1', r));
const api = 'http://127.0.0.1:' + gh.address().port;

const PORT = 18080;
async function start(dir) {
  const p = spawn('node', ['tools/serve-all.mjs'], { cwd: root, env: { ...process.env, NO_PROXY: '*', no_proxy: '*', PORT: String(PORT), OPEN_MARKET_DATA_DIR: dir, OPEN_MARKET_STORE_REPO: 'me/data', OPEN_MARKET_STORE_TOKEN: 'test-token', OPEN_MARKET_STORE_API: api, OPEN_MARKET_WANTED_SAVE_MS: '500' } });
  let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 80; i++) { try { const r = await fetch('http://127.0.0.1:' + PORT + '/api/health'); if (r.ok) return { p, log: () => log, health: await r.json() }; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  p.kill(); throw new Error('server did not start: ' + log);
}
const sellers = async () => (await (await fetch('http://127.0.0.1:' + PORT + '/sellers.json')).json());
const list = (j) => (Array.isArray(j) ? j : j.sellers || []);
const stop = (s) => new Promise((r) => { s.p.on('exit', r); s.p.kill(); });
const wait = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };

let fails = 0; const step = async (n, f) => { try { await f(); console.log('  pass  ' + n); } catch (e) { fails++; console.log('  FAIL  ' + n + '\n        ' + e.message); } };
const dir1 = await mkdtemp(join(tmpdir(), 'om-a-')), dir2 = await mkdtemp(join(tmpdir(), 'om-b-'));
let s = await start(dir1); let key;
await step('storage reports on', async () => assert.equal(s.health.stall_storage, 'on'));
await step('a new stall is saved to the pretend GitHub', async () => {
  const r = await (await fetch('http://127.0.0.1:' + PORT + '/api/stalls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Persist Farm', kind: 'farm', prices: 'Tomatoes 2.40 per kg\nEggs 4 per dozen', whatsapp: '+2348000000000', location: '12 Market Road, Ikeja, Lagos, Nigeria' }) })).json();
  assert.equal(r.ok, true, JSON.stringify(r)); key = r.owner_key;
  assert.ok(await wait(() => puts >= 1), 'saved within 15 seconds');
});
await step('an unmet request is kept anonymously and counted', async () => {
  const before = puts;
  const post = (b) => fetch('http://127.0.0.1:' + PORT + '/api/wanted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post({ query: 'Dragon Fruit!!', qty: 20, unit: 'kg', buyer: 'wholesaler' })).status, 200);
  await post({ query: 'dragon fruit', qty: 20, unit: 'kg', buyer: 'wholesaler' }); // same visitor, same ask: not counted twice
  await post({ query: 'x', buyer: 'home' }); // too short: ignored
  await post({ query: '<script>alert(1)</script> okra', buyer: 'nonsense' });
  const j = await (await fetch('http://127.0.0.1:' + PORT + '/api/wanted')).json();
  const d = j.items.find((i) => i.query === 'dragon fruit');
  assert.ok(d && d.count === 1 && d.qty === 20 && d.unit === 'kg' && d.buyer === 'wholesaler', JSON.stringify(j.items));
  assert.ok(!j.items.some((i) => /[<>]/.test(i.query)), 'markup is stripped');
  assert.ok(!j.items.some((i) => i.query.length < 2), 'tiny asks are ignored');
  assert.deepEqual(Object.keys(j.items[0]).sort(), ['buyer', 'count', 'last', 'qty', 'query', 'unit'], 'only the anonymous fields are kept');
  assert.ok(await wait(() => puts > before), 'wanted list saved');
});
await step('photos, reports, trust facts and the directory are saved and come back', async () => {
  const B = 'http://127.0.0.1:' + PORT; const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, 5)]).toString('base64');
  const call = async (path, method, body, hdr = {}) => { const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...hdr }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const add = await call('/api/stalls/persist-farm/photos/tomatoes', 'PUT', { keep: [], add: [jpeg] }, { 'X-Owner-Key': key });
  assert.equal(add.ok, true, JSON.stringify(add)); assert.match(add.photos[0], /img\/tomatoes-1\.jpg$/);
  assert.equal((await call('/api/stalls/persist-farm/photos/tomatoes', 'PUT', { keep: [], add: ['data:image/jpeg;base64,AAAA'] }, { 'X-Owner-Key': key })).ok, false, 'a fake photo is refused');
  assert.equal((await call('/api/stalls/persist-farm/photos/tomatoes', 'PUT', { keep: [], add: [jpeg] })).status, 404, 'no owner key, no upload');
  const rep = await call('/api/stalls/persist-farm/report', 'POST', { reason: 'fake' }); assert.equal(rep.ok, true);
  assert.equal((await call('/api/stalls/persist-farm/report', 'POST', { reason: 'nonsense' })).ok, false);
  const dir = await (await fetch(B + '/api/directory')).json(); const row = dir.sellers.find((x) => x.id === 'persist-farm');
  assert.ok(row && row.trust.photos === 1 && row.trust.reports === 1 && row.trust.label === 'new', JSON.stringify(row)); assert.ok(dir.sellers.some((x) => x.sample && x.network));
  assert.ok(list(await sellers()).find((x) => x.id === 'persist-farm').trust, 'the market list carries trust facts');
  const net = JSON.parse(await (await fetch(B + '/open_market.network.json')).text()); assert.ok(JSON.stringify(net).includes('persist_farm_stall'), 'the market agent network includes the new stall');
});
await step('verify needs the admin key', async () => {
  const B = 'http://127.0.0.1:' + PORT; const r = await fetch(B + '/api/admin/verify', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'x' }, body: JSON.stringify({ id: 'persist-farm' }) });
  assert.equal(r.status, 404, 'off when no admin key is set');
});
assert.ok(await wait(() => { const sn = JSON.parse(Buffer.from(stored, 'base64').toString()); return (sn.reports['persist-farm'] || []).length === 1 && sn.data['persist-farm'].items.some((i) => (i.images || []).length); }, 90000), 'photo and report saved');
await stop(s);
await step('a restart on an EMPTY folder brings the stall back', async () => {
  s = await start(dir2);
  assert.ok(list(await sellers()).some((x) => x.id === 'persist-farm'), 'stall restored: ' + s.log());
});
await step('the photo and report come back, read as a big stored file', async () => {
  const B = 'http://127.0.0.1:' + PORT; const inv = await (await fetch('http://127.0.0.1:8101/inventory.json')).json();
  assert.deepEqual(inv.items.find((i) => i.id === 'tomatoes').images, ['img/tomatoes-1.jpg']);
  assert.equal((await fetch('http://127.0.0.1:8101/img/tomatoes-1.jpg')).status, 200);
  const row = (await (await fetch(B + '/api/directory')).json()).sellers.find((x) => x.id === 'persist-farm'); assert.equal(row.trust.reports, 1); assert.equal(row.trust.photos, 1);
});
await step('the wanted list comes back too', async () => {
  const j = await (await fetch('http://127.0.0.1:' + PORT + '/api/wanted')).json();
  assert.ok(j.items.some((i) => i.query === 'dragon fruit'));
});
await step('the owner key still works after the restore', async () => {
  const r = await fetch('http://127.0.0.1:' + PORT + '/api/stalls/persist-farm', { headers: { 'X-Owner-Key': key } });
  assert.equal(r.status, 200);
  const bad = await fetch('http://127.0.0.1:' + PORT + '/api/stalls/persist-farm', { headers: { 'X-Owner-Key': 'wrong' } });
  assert.notEqual(bad.status, 200);
});
await step('deleting a stall is saved too', async () => {
  const before = puts;
  const r = await fetch('http://127.0.0.1:' + PORT + '/api/stalls/persist-farm', { method: 'DELETE', headers: { 'X-Owner-Key': key } });
  assert.equal(r.status, 200); assert.ok(await wait(() => puts > before), 'delete saved');
});
await stop(s);
const dir3 = await mkdtemp(join(tmpdir(), 'om-c-'));
await step('after the delete, a fresh start does not bring it back', async () => {
  s = await start(dir3); assert.ok(!list(await sellers()).some((x) => x.id === 'persist-farm')); await stop(s);
});
gh.close(); for (const d of [dir1, dir2, dir3]) await rm(d, { recursive: true, force: true });
console.log(fails ? fails + ' check(s) failed' : 'All persistence checks passed'); process.exit(fails ? 1 : 0);
