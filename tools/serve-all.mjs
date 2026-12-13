// Serves the market and every seller with the headers agent sites need.
// Local mode: one port per site. Public mode (config/deploy.json or OPEN_MARKET_DOMAIN): one port, every site on its own https host name.
// It follows Cognizant's reference server (vendor/agentify-website/scripts/serve_site.mjs): CORS on the public agent files,
// the worker policy on the sandbox, no framing block on bridge/. It also opens up inventory.json and sellers.json,
// because a seller's price list is public on purpose: agents and the shopper read it.
// The shopper opens as 127.0.0.1 and every seller as localhost, so no two sites that call each other share a cookie host.
// Run:  node tools/serve-all.mjs
import './node-check.mjs';
import http from 'node:http';
import https from 'node:https';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, stat, realpath, writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STALLS } from './sample-stalls.mjs';
import { loadDeploy, sellerUrl, shopperUrl, siteFor, RESERVED, SAMPLE_PORTS, FIRST_LIVE_PORT } from './hosts.mjs';
import { ROLES, parsePriceList, slugify } from '../shared/stall-kit.js';
import { writeSellerSite } from './seller-site.mjs';
import { basicRoute, basicMode, assistantStats } from './basic-route.mjs';
import { restoreStore, queueSave, storeStatus } from './persist.mjs';
import { loadWanted, addWanted, listWanted } from './wanted.mjs';
import { buildShopper } from './shopper-site.mjs';
import { loadReports, addReport, dropReports, trustOf, noteHistory, REPORT_REASONS } from './trust.mjs';
import { readPhoto, MAX_PHOTOS_PER_ITEM, MAX_PHOTOS_PER_STALL } from './photos.mjs';
import { cleanup } from './cleanup-old-files.mjs';
await cleanup(true);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const deploy = loadDeploy();
const PUBLIC = deploy.mode === 'public';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };
// Copied from the reference server so the runtime's sandbox worker gets the same policy.
const WORKER_CSP = (await readFile(join(root, 'vendor/agentify-website/scripts/serve_site.mjs'), 'utf8')).match(/WORKER_CSP\s*=\s*([\s\S]*?);\n/);
const workerCsp = WORKER_CSP ? Function('"use strict"; return (' + WORKER_CSP[1] + ')')() : "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'";

async function publicPaths(dir) {
  const paths = new Set(['/.well-known/agent-facts', '/agent-manifest.json', '/links.json', '/agent-mcp.json', '/inventory.json', '/sellers.json']);
  try {
    const m = JSON.parse(await readFile(join(dir, 'agent-manifest.json'), 'utf8'));
    for (const n of m.networks || []) if (n.hocon && !/^[a-z][a-z0-9+.-]*:/i.test(n.hocon)) paths.add('/' + n.hocon.replace(/^(\.\/|\/)+/, ''));
    const p = String((m.linking || {}).protocol || '').match(/^([a-z][a-z0-9-]*)-link\/v1$/);
    if (p) { paths.add(`/.well-known/${p[1]}.json`); paths.add(`/.well-known/${p[1]}-agent.json`); }
  } catch { /* no manifest */ }
  return paths;
}

async function makeHandler(dir, extra) {
  const base = await realpath(dir);
  return async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (extra && await extra(req, res, p)) return;
      if (p.endsWith('/')) p += 'index.html';
      const file = join(base, p);
      if (file !== base && !file.startsWith(base + sep)) { res.writeHead(403); return res.end('Forbidden'); }
      if (!(await stat(file)).isFile()) throw new Error('not a file');
      const headers = { 'Content-Type': p === '/.well-known/agent-facts' ? TYPES['.json'] : TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' };
      if (p.startsWith('/img/') || (await publicPaths(base)).has(p)) headers['Access-Control-Allow-Origin'] = '*';
      if (p === '/runtime/sandbox-worker.js') headers['Content-Security-Policy'] = workerCsp;
      res.writeHead(200, headers); res.end(req.method === 'HEAD' ? '' : await readFile(file));
    } catch { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('Not found'); }
  };
}

const TLS = process.env.OPEN_MARKET_TLS_CERT && process.env.OPEN_MARKET_TLS_KEY ? { cert: await readFile(process.env.OPEN_MARKET_TLS_CERT), key: await readFile(process.env.OPEN_MARKET_TLS_KEY) } : null;
function listen(handler, port, host) {
  return new Promise((resolve) => {
    const server = (TLS ? https.createServer(TLS, handler) : http.createServer(handler));
    server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Stop whatever uses it and try again.` : e.message); process.exit(2); });
    server.listen(port, host, () => resolve(server));
  });
}

// ---- stalls that sellers create from the "Sell here" form ----
// Each one is a real seller site written into live/<slug>/ and served on its own port, like the samples.
const LIVE = process.env.OPEN_MARKET_DATA_DIR ? join(process.env.OPEN_MARKET_DATA_DIR) : join(root, 'live'); const REG = join(LIVE, 'registry.json');
const readReg = async () => { try { return JSON.parse(await readFile(REG, 'utf8')); } catch { return []; } };
const MAX_LIVE = 200;
const json = (res, code, body, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...extra }); res.end(JSON.stringify(body)); };
const line = (v, n = 160) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);
let creating = Promise.resolve();
const urlsFor = (slug, port) => { const base = sellerUrl(slug, deploy, port); return { base, network: base + slug.replace(/-/g, '_') + '_stall' }; };
const servers = new Map(); const handlers = new Map();
// Start serving one stall: its own port locally, or a host name behind the single public server.
async function mount(entry, dir) {
  const h = await makeHandler(dir, null);
  if (PUBLIC) handlers.set(entry.id, h); else servers.set(entry.id, await listen(h, entry.port, '127.0.0.1'));
}
async function unmount(id) {
  handlers.delete(id); const sv = servers.get(id); if (sv) { sv.close(); sv.closeAllConnections?.(); servers.delete(id); }
}
// Entries made in another mode, or before this version, get the right address for how the app runs now.
async function normalizeRegistry() {
  const reg = await readReg(); let used = Math.max(FIRST_LIVE_PORT - 1, ...reg.map((r) => r.port || 0));
  for (const e of reg) { if (!PUBLIC && !e.port) e.port = ++used; Object.assign(e, urlsFor(e.id, e.port)); }
  await mkdir(LIVE, { recursive: true }); await writeFile(REG, JSON.stringify(reg, null, 2));
}
const hashKey = (k) => createHash('sha256').update(String(k)).digest('hex');
const keyOk = (req, entry) => { const got = Buffer.from(hashKey(req.headers['x-owner-key'] || '')); const want = Buffer.from(entry.key_hash || ''); return got.length === want.length && timingSafeEqual(got, want); };
const num = (v, d) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

// Stalls made before owner keys existed have no data file. Rebuild one from the stall's own inventory so it can be claimed and managed.
async function migrateLegacy() {
  const reg = await readReg();
  for (const e of reg) {
    const file = join(LIVE, e.id + '.data.json');
    try { await readFile(file, 'utf8'); continue; } catch { /* needs migrating */ }
    try {
      const inv = JSON.parse(await readFile(join(LIVE, e.id, 'inventory.json'), 'utf8')); const sl = inv.seller || {};
      const spec = { slug: e.id, name: sl.name || e.name, role: sl.role || e.role, sample: false, currency: inv.currency || 'USD', offers: sl.description || 'goods', description: sl.description || e.name, color: '#1c6b3c', profile: sl.profile || {}, contact: sl.contact || {} };
      await writeFile(file, JSON.stringify({ spec, items: inv.items }, null, 2));
      console.log('Prepared ' + e.name + ' so its owner can claim it.');
    } catch (err) { console.log('Could not prepare ' + e.id + ': ' + err.message); }
  }
}
await restoreStore(LIVE, async (id, d) => { await writeSellerSite({ dir: join(LIVE, id), spec: d.spec, items: d.items, now: Date.now() }); });
await migrateLegacy();
await loadWanted(LIVE);
await loadReports(LIVE);
const trustCache = new Map(); // stall id -> its trust facts, so listing the market never reads every stall's data
async function refreshTrust(id) { const { entry, data } = await loadStall(id); if (entry && data) trustCache.set(id, trustOf(entry, data)); else trustCache.delete(id); }
// The market's own agent network lists every seller it can ask. Stalls made with Sell here are added to it (and removed when deleted),
// so the assistant can ask them questions too. Each is still behind the visitor's consent card, and each stall's own network was already checked when it was made.
let shopperTimer = null, shopperRunning = Promise.resolve();
async function refreshShopper() {
  try {
    const samples = JSON.parse(await readFile(join(root, 'sites/shopper/sellers.json'), 'utf8'));
    const live = (await readReg()).filter((r) => r.network).sort((a, b) => String(b.created || '').localeCompare(String(a.created || ''))).map(({ id, name, role, base, network }) => ({ id, name, role, base, sample: false, network }));
    const r = await buildShopper({ deploy, sellers: [...(Array.isArray(samples) ? samples : samples.sellers || []), ...live], staticSellers: false });
    console.log('Market agent network updated: ' + r.peers + ' seller agents (' + live.length + ' from Sell here). ' + r.result.split('\n').pop());
  } catch (e) { console.log('Could not update the market agent network: ' + e.message); }
}
function scheduleShopper(delay = 1500) { clearTimeout(shopperTimer); shopperTimer = setTimeout(() => { shopperRunning = shopperRunning.then(refreshShopper); }, delay); }
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim(); // the last entry is the one the host's own proxy added

async function loadStall(id) {
  const reg = await readReg(); const entry = reg.find((r) => r.id === id); if (!entry) return {};
  try { return { entry, data: JSON.parse(await readFile(join(LIVE, id + '.data.json'), 'utf8')) }; } catch { return { entry }; }
}

async function updateStall(entry, data, input) {
  const spec = data.spec; const d = input.details || {};
  if ('description' in d) { spec.description = line(d.description, 200) || spec.name; spec.offers = line(d.description, 120) || spec.offers; }
  spec.profile = { location: line(d.location ?? spec.profile.location), hours: line(d.hours ?? spec.profile.hours), delivery: line(d.delivery ?? spec.profile.delivery), payment: line(d.payment ?? spec.profile.payment) };
  if (!spec.profile.location && !('location' in d && String(d.location).trim())) { /* older stalls made before the address was required may stay as they are */ } else if (spec.profile.location.length < 8) return { code: 400, body: { ok: false, reason: 'Keep your stall or farm address (street, city and country) so buyers know where you are.' } };
  const whatsapp = line(d.whatsapp ?? spec.contact.whatsapp, 30); const email = line(d.email ?? spec.contact.email, 80);
  if (!whatsapp && !email) return { code: 400, body: { ok: false, reason: 'Keep a WhatsApp number or an email so buyers can reach you.' } };
  spec.contact = { whatsapp, email };
  if (['USD', 'EUR', 'GBP', 'NGN', 'KES', 'GHS', 'ZAR', 'INR', 'CAD', 'AUD'].includes(d.currency)) spec.currency = d.currency;
  const nowIso = new Date().toISOString(); const old = new Map(data.items.map((i) => [i.id, i]));
  const next = []; const did = new Set();
  for (const prev of data.items) if ((input.items || []).some((r) => r.id === prev.id && r.remove)) did.add('remove');
  for (const row of (input.items || []).slice(0, 200)) {
    const prev = old.get(row.id); if (!prev || row.remove) continue;
    const it = { ...prev, name: line(row.name, 60) || prev.name, unit: line(row.unit, 15) || undefined };
    const price = num(row.price, prev.price); if (!(price > 0)) return { code: 400, body: { ok: false, reason: 'The price of ' + it.name + ' must be more than zero.' } };
    const qty = row.qty === '' || row.qty === undefined || row.qty === null ? undefined : Math.max(0, num(row.qty, 0));
    const inStock = row.in_stock !== false && qty !== 0;
    const minOrder = Math.max(0, num(row.min_order, 0)) || undefined;
    if (spec.role === 'wholesaler' && !(minOrder >= 2)) return { code: 400, body: { ok: false, reason: it.name + ': wholesalers sell in bulk only, so the minimum order must be at least 2.' } };
    if (price !== prev.price) { it.price_checked_at = nowIso; did.add('price'); }
    if (qty !== prev.qty || inStock !== (prev.in_stock !== false)) { it.stock_checked_at = nowIso; did.add('stock'); }
    Object.assign(it, { price, qty, in_stock: inStock, min_order: minOrder });
    if (input.confirm_all) { it.stock_checked_at = nowIso; it.price_checked_at = nowIso; did.add('confirm'); }
    next.push(it);
  }
  if (input.add_prices) {
    const used = new Set(next.map((i) => i.id));
    for (const it of parsePriceList(String(input.add_prices).slice(0, 20000))) {
      let id = it.id; for (let n = 2; used.has(id); n++) id = it.id + '-' + n; used.add(id);
      const m = Math.max(0, num(input.add_min_order, 0)) || (spec.role === 'wholesaler' ? 10 : undefined);
      next.push({ ...it, id, min_order: m, stock_checked_at: nowIso, price_checked_at: nowIso }); did.add('add');
    }
  }
  if (!next.length) return { code: 400, body: { ok: false, reason: 'A stall needs at least one item.' } };
  data.items = next.slice(0, 200);
  for (const k of did) noteHistory(data, k);
  await writeFile(join(LIVE, entry.id + '.data.json'), JSON.stringify(data, null, 2));
  const checked = await writeSellerSite({ dir: join(LIVE, entry.id), spec, items: data.items, now: Date.now() });
  await refreshTrust(entry.id);
  return { code: 200, body: { ok: true, items: data.items.length, note: checked } };
}

async function createStall(input) {
  const reg = await readReg();
  if (reg.length >= MAX_LIVE) return { code: 429, body: { ok: false, reason: 'This market is full for now.' } };
  const name = line(input.name, 60); const kind = line(input.kind, 20);
  if (!name) return { code: 400, body: { ok: false, field: 'name', reason: 'Enter your business name.' } };
  if (!ROLES[kind] || kind === 'other') return { code: 400, body: { ok: false, field: 'kind', reason: 'Choose what kind of seller you are.' } };
  const items = parsePriceList(String(input.prices || '').slice(0, 20000)).slice(0, 200);
  if (!items.length) return { code: 400, body: { ok: false, field: 'prices', reason: 'Add at least one price, one per line, like: Tomatoes 2.40 per kg' } };
  const whatsapp = line(input.whatsapp, 30); const email = line(input.email, 80);
  if (!whatsapp && !email) return { code: 400, body: { ok: false, field: 'whatsapp', reason: 'Add a WhatsApp number or an email so buyers can reach you.' } };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { code: 400, body: { ok: false, field: 'email', reason: 'That email address does not look right.' } };
  const address = line(input.location, 160);
  if (address.length < 8) return { code: 400, body: { ok: false, field: 'location', reason: 'Enter your stall or farm address (street, city and country) so buyers know where you are.' } };
  const minOrder = Math.max(0, Number(input.min_order) || 0);
  if (kind === 'wholesaler' && minOrder < 2) return { code: 400, body: { ok: false, field: 'min_order', reason: 'Wholesalers sell in bulk only. Enter the smallest order you accept, at least 2 units.' } };
  for (const it of items) if (minOrder) it.min_order = minOrder;
  const stem = slugify(name).slice(0, 40).replace(/-+$/g, '') || 'stall';
  let slug = stem; const taken = new Set([...reg.map((r) => r.id), ...STALLS.map((x) => x.slug), ...RESERVED]);
  for (let n = 2; taken.has(slug); n++) slug = stem + '-' + n;
  const port = Math.max(FIRST_LIVE_PORT - 1, ...reg.map((r) => r.port || 0)) + 1;
  const cur = ['USD', 'EUR', 'GBP', 'NGN', 'KES', 'GHS', 'ZAR', 'INR', 'CAD', 'AUD'].includes(input.currency) ? input.currency : 'USD';
  const spec = { slug, name, base: sellerUrl(slug, deploy, port), role: kind, sample: false, currency: cur, offers: line(input.description, 120) || 'goods', description: line(input.description, 200) || name, color: '#1c6b3c',
    profile: { location: address, hours: line(input.hours), delivery: line(input.delivery), payment: line(input.payment) }, contact: { whatsapp, email } };
  const dir = join(LIVE, slug);
  await mkdir(dir, { recursive: true });
  const now = Date.now(); const stamp = new Date(now).toISOString();
  for (const it of items) { it.stock_checked_at = stamp; it.price_checked_at = stamp; }
  await writeFile(join(LIVE, slug + '.data.json'), JSON.stringify({ spec, items, history: [{ at: stamp, kind: 'created' }] }, null, 2));
  const checked = await writeSellerSite({ dir, spec, items, now });
  const ownerKey = randomBytes(16).toString('hex');
  const entry = { id: slug, name, role: kind, key_hash: hashKey(ownerKey), ...(PUBLIC ? {} : { port }), ...urlsFor(slug, port), sample: false, created: new Date().toISOString() };
  await writeFile(REG, JSON.stringify([...reg, entry], null, 2));
  await mount(entry, dir); await refreshTrust(slug);
  console.log('New stall: ' + name + ' at ' + entry.base + ' (' + checked + ')');
  return { code: 200, body: { ok: true, id: slug, name, url: entry.base, items: items.length, owner_key: ownerKey, note: checked } };
}

const VERSION = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const shopperExtra = async (req, res, p) => {
  if (await basicRoute(req, res, p)) return true;
  if (p === '/api/wanted' && req.method === 'GET') { res.setHeader('Cache-Control', 'no-store'); json(res, 200, { items: listWanted() }); return true; }
  if (p === '/api/wanted' && req.method === 'POST') {
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 2000) { json(res, 413, { ok: false }); return true; } }
    let b = null; try { b = JSON.parse(raw); } catch { json(res, 400, { ok: false }); return true; }
    const r = await addWanted(b, clientIp(req)); if (r.changed) queueSave(LIVE, Number(process.env.OPEN_MARKET_WANTED_SAVE_MS || 60000)); json(res, 200, { ok: r.ok }); return true;
  }
  if (p === '/api/health') { json(res, 200, { ok: true, stall_maker: true, version: VERSION, mode: deploy.mode, free_assistant: basicMode(), assistant_use: assistantStats(), stall_storage: storeStatus() }); return true; }
  if (p === '/sellers.json' && req.method === 'GET') {
    const base = JSON.parse(await readFile(join(root, 'sites/shopper/sellers.json'), 'utf8'));
    const live = (await readReg()).map(({ id, name, role, base: b, sample, network }) => ({ id, name, role, base: b, sample, network, trust: trustCache.get(id) || null }));
    json(res, 200, Array.isArray(base) ? [...base, ...live] : { ...base, sellers: [...(base.sellers || []), ...live] }); return true;
  }
  if (p === '/api/directory' || p === '/.well-known/open-market-directory.json') {
    const samples = JSON.parse(await readFile(join(root, 'sites/shopper/sellers.json'), 'utf8')); const reg = await readReg();
    const row = (x, sample) => ({ id: x.id, name: x.name, kind: x.role, sample, page: x.base, network: x.network, agent_manifest: x.base + 'agent-manifest.json', agent_facts: x.base + '.well-known/agent-facts', price_list: x.base + 'inventory.json', shared_tools: ['get_price_list', 'check_availability'], trust: sample ? null : trustCache.get(x.id) || null });
    json(res, 200, { name: 'Open Market directory', about: 'Every seller in this market is its own agent website. Fetch a seller\'s agent_manifest or agent_facts to see what its agent can do. Trust facts are shown as they are; Open Market does not score sellers.', market: shopperUrl(deploy), market_tools: ['list_sellers', 'compare_sellers'], generated_at: new Date().toISOString(), sellers: [...(Array.isArray(samples) ? samples : samples.sellers || []).map((x) => row(x, true)), ...reg.map((x) => row(x, false))] }); return true;
  }
  const rp = p.match(/^\/api\/stalls\/([a-z0-9-]+)\/report$/);
  if (rp && req.method === 'POST') {
    const reg = await readReg(); if (!reg.some((r) => r.id === rp[1])) { json(res, 404, { ok: false, reason: 'No such stall.' }); return true; }
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 2000) { json(res, 413, { ok: false }); return true; } }
    let b = null; try { b = JSON.parse(raw); } catch { json(res, 400, { ok: false, reason: 'Could not read the report.' }); return true; }
    const r = await addReport(rp[1], b, clientIp(req));
    if (r.changed) { await refreshTrust(rp[1]); queueSave(LIVE, Number(process.env.OPEN_MARKET_WANTED_SAVE_MS || 60000)); }
    json(res, r.ok ? 200 : 400, { ok: r.ok, reason: r.reason, thanks: r.ok ? 'Thank you. Reports are anonymous. A stall reported by several different buyers is flagged for everyone.' : undefined }); return true;
  }
  if (p === '/api/admin/verify' && req.method === 'POST') {
    const ADMIN = process.env.OPEN_MARKET_ADMIN_KEY || '';
    if (!ADMIN) { json(res, 404, { ok: false }); return true; }
    const got = Buffer.from(hashKey(req.headers['x-admin-key'] || '')), want = Buffer.from(hashKey(ADMIN));
    if (!(got.length === want.length && timingSafeEqual(got, want))) { json(res, 403, { ok: false, reason: 'Wrong admin key.' }); return true; }
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 2000) { json(res, 413, { ok: false }); return true; } }
    let b = null; try { b = JSON.parse(raw); } catch { json(res, 400, { ok: false }); return true; }
    creating = creating.then(async () => {
      const reg = await readReg(); const e = reg.find((r) => r.id === b.id); if (!e) return { code: 404, body: { ok: false, reason: 'No such stall.' } };
      if (b.verified === false) delete e.verified; else e.verified = { by: 'Open Market', at: new Date().toISOString(), note: String(b.note || '').slice(0, 140) };
      await writeFile(REG, JSON.stringify(reg, null, 2)); await refreshTrust(e.id); return { code: 200, body: { ok: true, id: e.id, verified: !!e.verified } };
    }).catch((err) => ({ code: 500, body: { ok: false, reason: err.message } }));
    const r = await creating; if (r.code < 300) queueSave(LIVE); json(res, r.code, r.body); return true;
  }
  if (p === '/api/admin/delete' && req.method === 'POST') {
    const ADMIN = process.env.OPEN_MARKET_ADMIN_KEY || '';
    if (!ADMIN) { json(res, 404, { ok: false }); return true; }
    const got = Buffer.from(hashKey(req.headers['x-admin-key'] || '')), want = Buffer.from(hashKey(ADMIN));
    if (!(got.length === want.length && timingSafeEqual(got, want))) { json(res, 403, { ok: false, reason: 'Wrong admin key.' }); return true; }
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 2000) { json(res, 413, { ok: false }); return true; } }
    let b = null; try { b = JSON.parse(raw); } catch { json(res, 400, { ok: false }); return true; }
    creating = creating.then(async () => {
      const reg = await readReg(); const e = reg.find((r) => r.id === b.id && !r.sample);
      if (!e) return { code: 404, body: { ok: false, reason: 'No such stall.' } };
      await writeFile(REG, JSON.stringify(reg.filter((r) => r.id !== e.id), null, 2));
      await unmount(e.id);
      await rm(join(LIVE, e.id), { recursive: true, force: true }); await rm(join(LIVE, e.id + '.data.json'), { force: true }); trustCache.delete(e.id); await dropReports(e.id);
      console.log('Deleted stall ' + e.name + ' (admin)');
      return { code: 200, body: { ok: true, id: e.id } };
    }).catch((err) => ({ code: 500, body: { ok: false, reason: err.message } }));
    const r = await creating; if (r.code < 300) { queueSave(LIVE); scheduleShopper(); } json(res, r.code, r.body); return true;
  }
  if (p === '/api/claimable' && req.method === 'GET') { json(res, 200, { ok: true, stalls: (await readReg()).filter((r) => !r.key_hash).map((r) => ({ id: r.id, name: r.name })) }); return true; }
  const cl = p.match(/^\/api\/stalls\/([a-z0-9-]+)\/claim$/);
  if (cl && req.method === 'POST') {
    creating = creating.then(async () => {
      const reg = await readReg(); const e = reg.find((r) => r.id === cl[1]);
      if (!e || e.key_hash) return { code: 404, body: { ok: false, reason: 'That stall cannot be claimed.' } };
      const key = randomBytes(16).toString('hex'); e.key_hash = hashKey(key); await writeFile(REG, JSON.stringify(reg, null, 2));
      return { code: 200, body: { ok: true, id: e.id, name: e.name, url: e.base, owner_key: key } };
    }).catch((err) => ({ code: 500, body: { ok: false, reason: err.message } }));
    const r = await creating; if (r.code < 300) queueSave(LIVE); json(res, r.code, r.body); return true;
  }
  const ph = p.match(/^\/api\/stalls\/([a-z0-9-]+)\/photos\/([a-z0-9-]+)$/);
  if (ph && req.method === 'PUT') {
    const { entry, data } = await loadStall(ph[1]);
    if (!entry || !data || !keyOk(req, entry)) { json(res, 404, { ok: false, reason: 'No stall with that owner key.' }); return true; }
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 400000) { json(res, 413, { ok: false, reason: 'That photo is too big. Photos are shrunk before they are sent; try a different one.' }); return true; } }
    let input; try { input = JSON.parse(raw); } catch { json(res, 400, { ok: false, reason: 'Could not read the photo.' }); return true; }
    creating = creating.then(async () => {
      const it = data.items.find((x) => x.id === ph[2]); if (!it) return { code: 404, body: { ok: false, reason: 'That item is not in the stall.' } };
      const have = Array.isArray(it.images) ? it.images : [];
      const keep = (Array.isArray(input.keep) ? input.keep : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < have.length).map((n) => have[n]);
      const added = []; for (const d of (Array.isArray(input.add) ? input.add : []).slice(0, MAX_PHOTOS_PER_ITEM)) { if (!readPhoto(d)) return { code: 400, body: { ok: false, reason: 'One photo could not be used. Use a normal photo (JPEG); it is shrunk automatically.' } }; added.push(d); }
      const next = [...keep, ...added].slice(0, MAX_PHOTOS_PER_ITEM);
      const others = data.items.filter((x) => x !== it).reduce((n, x) => n + (x.images || []).length, 0);
      if (others + next.length > MAX_PHOTOS_PER_STALL) return { code: 400, body: { ok: false, reason: 'A stall can have up to ' + MAX_PHOTOS_PER_STALL + ' photos. Remove one from another item first.' } };
      it.images = next.length ? next : undefined; noteHistory(data, 'photo');
      await writeFile(join(LIVE, entry.id + '.data.json'), JSON.stringify(data, null, 2));
      const checked = await writeSellerSite({ dir: join(LIVE, entry.id), spec: data.spec, items: data.items, now: Date.now() });
      await refreshTrust(entry.id);
      return { code: 200, body: { ok: true, photos: next.map((_, n) => entry.base + 'img/' + it.id + '-' + (n + 1) + '.jpg'), note: checked } };
    }).catch((e) => ({ code: 500, body: { ok: false, reason: 'Could not save the photo: ' + e.message } }));
    const r = await creating; if (r.code < 300) queueSave(LIVE); json(res, r.code, r.body); return true;
  }
  const mm = p.match(/^\/api\/stalls\/([a-z0-9-]+)$/);
  if (mm) {
    const { entry, data } = await loadStall(mm[1]);
    if (!entry || !data || !keyOk(req, entry)) { json(res, 404, { ok: false, reason: 'No stall with that owner key.' }); return true; }
    if (req.method === 'GET') { const sp = data.spec; json(res, 200, { ok: true, id: entry.id, name: sp.name, role: sp.role, url: entry.base, currency: sp.currency, details: { description: sp.description, ...sp.profile, ...sp.contact }, items: data.items.map((i) => ({ id: i.id, name: i.name, unit: i.unit || '', price: i.price, min_order: i.min_order || '', qty: typeof i.qty === 'number' ? i.qty : '', in_stock: i.in_stock !== false, stock_checked_at: i.stock_checked_at, price_checked_at: i.price_checked_at, photos: (i.images || []).map((_, n) => entry.base + 'img/' + i.id + '-' + (n + 1) + '.jpg') })), photo_limits: { per_item: MAX_PHOTOS_PER_ITEM, per_stall: MAX_PHOTOS_PER_STALL } }); return true; }
    if (req.method === 'DELETE') {
      creating = creating.then(async () => {
        const reg = await readReg(); await writeFile(REG, JSON.stringify(reg.filter((r) => r.id !== entry.id), null, 2));
        await unmount(entry.id);
        await rm(join(LIVE, entry.id), { recursive: true, force: true }); await rm(join(LIVE, entry.id + '.data.json'), { force: true }); trustCache.delete(entry.id); await dropReports(entry.id);
        console.log('Deleted stall ' + entry.name);
        return { code: 200, body: { ok: true } };
      }).catch((e) => ({ code: 500, body: { ok: false, reason: 'Could not delete the stall: ' + e.message } }));
      const r = await creating; if (r.code < 300) { queueSave(LIVE); scheduleShopper(); } json(res, r.code, r.body); return true;
    }
    if (req.method === 'PUT') {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 200000) { json(res, 413, { ok: false, reason: 'That is too much text.' }); return true; } }
      let input; try { input = JSON.parse(raw); } catch { json(res, 400, { ok: false, reason: 'Could not read the form.' }); return true; }
      creating = creating.then(() => updateStall(entry, data, input)).catch((e) => ({ code: 500, body: { ok: false, reason: 'Could not update the stall: ' + e.message } }));
      const r = await creating; if (r.code < 300) queueSave(LIVE); json(res, r.code, r.body); return true;
    }
  }
  if (p === '/api/stalls' && req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Content-Type, X-Owner-Key' }); res.end(); return true; }
  if (p === '/api/stalls' && req.method === 'POST') {
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 100000) { json(res, 413, { ok: false, reason: 'That is too much text.' }); return true; } }
    let input; try { input = JSON.parse(raw); } catch { json(res, 400, { ok: false, reason: 'Could not read the form.' }); return true; }
    creating = creating.then(() => createStall(input)).catch((e) => ({ code: 500, body: { ok: false, reason: 'Could not build the stall: ' + e.message } }));
    const r = await creating; if (r.code < 300) { queueSave(LIVE); scheduleShopper(); } json(res, r.code, r.body); return true;
  }
  return false;
};

await normalizeRegistry();
for (const r of await readReg()) await refreshTrust(r.id);
if ((await readReg()).length) await refreshShopper();
const shopperHandler = await makeHandler(join(root, 'sites/shopper'), shopperExtra);
if (PUBLIC) {
  handlers.set('shopper', shopperHandler);
  for (const st of STALLS) handlers.set(st.slug, await makeHandler(join(root, 'sites', st.dir), null));
  for (const r of await readReg()) await mount(r, join(LIVE, r.id));
  await listen((req, res) => {
    const who = siteFor(req.headers.host, deploy); const h = who && handlers.get(who);
    if (h) return h(req, res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('No site is served at this address.');
  }, deploy.port, '0.0.0.0');
  console.log('Open Market is running for ' + deploy.scheme + '://' + deploy.domain + '/ (sellers at ' + deploy.scheme + '://<seller>.' + deploy.domain + '/). Port ' + deploy.port + '.');
} else {
  await listen(shopperHandler, deploy.port, '127.0.0.1'); console.log('Open ' + shopperUrl(deploy) + '  (the market)');
  for (const st of STALLS) { await listen(await makeHandler(join(root, 'sites', st.dir), null), SAMPLE_PORTS[st.slug], '127.0.0.1'); console.log('Open ' + sellerUrl(st.slug, deploy) + '  (' + st.dir + ')'); }
  for (const r of await readReg()) { await mount(r, join(LIVE, r.id)); console.log('Open ' + r.base + '  (' + r.id + ', made on the Sell here form)'); }
  console.log('\nOpen Market is running. Open ' + shopperUrl(deploy) + ' in your browser. Press Ctrl+C to stop.');
}
