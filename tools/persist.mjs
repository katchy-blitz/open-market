// Keeps stalls made with "Sell here" when the host forgets its files (for example Render's free plan, which has no disk).
// Off unless both settings exist, so nothing changes on your own computer:
//   OPEN_MARKET_STORE_REPO   a PRIVATE GitHub repository, as owner/name  (it holds stall data and owner-key hashes)
//   OPEN_MARKET_STORE_TOKEN  a fine-grained GitHub token with Contents: read and write on that one repository
// On start the stalls are restored from the repository; after every change they are saved back (a few seconds later).
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const REPO = process.env.OPEN_MARKET_STORE_REPO || '', TOKEN = process.env.OPEN_MARKET_STORE_TOKEN || '';
const FILE = process.env.OPEN_MARKET_STORE_FILE || 'stalls.json';
const API = (process.env.OPEN_MARKET_STORE_API || 'https://api.github.com').replace(/\/$/, '');
export const storeOn = () => Boolean(REPO && TOKEN);
const url = () => `${API}/repos/${REPO}/contents/${FILE}`;
const hdr = () => ({ Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'open-market', 'X-GitHub-Api-Version': '2022-11-28' });

let sha = null, timer = null, due = 0, running = Promise.resolve(), lastError = '';
export const storeStatus = () => (!storeOn() ? 'off' : lastError ? 'error' : 'on');

/** Fills an empty data folder from the stored copy. :returns: how many stalls came back. */
export async function restoreStore(LIVE, rebuild) {
  if (!storeOn()) return 0;
  try {
    const have = JSON.parse(await readFile(join(LIVE, 'registry.json'), 'utf8')); if (have.length) return 0;
  } catch { /* empty folder: restore */ }
  try {
    const r = await fetch(url(), { headers: hdr() });
    if (r.status === 404) { console.log('Stall storage is on and empty.'); return 0; }
    if (!r.ok) throw new Error('GitHub answered ' + r.status);
    const j = await r.json(); sha = j.sha;
    let b64 = j.content;
    if (!b64 || j.encoding === 'none') { // a file over 1 MB (stalls with photos) comes back without its content: read it as a git blob
      const b = await fetch(`${API}/repos/${REPO}/git/blobs/${j.sha}`, { headers: hdr() });
      if (!b.ok) throw new Error('GitHub answered ' + b.status + ' for the stored file');
      b64 = (await b.json()).content;
    }
    const snap = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    await mkdir(LIVE, { recursive: true });
    await writeFile(join(LIVE, 'registry.json'), JSON.stringify(snap.registry || [], null, 2));
    if (Array.isArray(snap.wanted)) await writeFile(join(LIVE, 'wanted.json'), JSON.stringify(snap.wanted, null, 2));
    if (snap.reports) await writeFile(join(LIVE, 'reports.json'), JSON.stringify(snap.reports, null, 2));
    let n = 0;
    for (const e of snap.registry || []) {
      const d = (snap.data || {})[e.id]; if (!d) continue;
      await writeFile(join(LIVE, e.id + '.data.json'), JSON.stringify(d, null, 2));
      await rebuild(e.id, d); n++;
    }
    console.log('Restored ' + n + ' stall(s) from storage.'); return n;
  } catch (e) { lastError = e.message; console.log('Could not restore stalls from storage: ' + e.message); return 0; }
}

async function snapshot(LIVE) {
  let registry = []; try { registry = JSON.parse(await readFile(join(LIVE, 'registry.json'), 'utf8')); } catch { /* none */ }
  const data = {};
  for (const f of await readdir(LIVE).catch(() => [])) if (f.endsWith('.data.json')) data[f.slice(0, -10)] = JSON.parse(await readFile(join(LIVE, f), 'utf8'));
  let wanted = []; try { wanted = JSON.parse(await readFile(join(LIVE, 'wanted.json'), 'utf8')); } catch { /* none */ }
  let reports = {}; try { reports = JSON.parse(await readFile(join(LIVE, 'reports.json'), 'utf8')); } catch { /* none */ }
  return { saved_at: new Date().toISOString(), registry, data, wanted, reports };
}

async function put(LIVE) {
  const body = Buffer.from(JSON.stringify(await snapshot(LIVE))).toString('base64');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (sha === null) { const g = await fetch(url(), { headers: hdr() }); if (g.ok) sha = (await g.json()).sha; }
    const r = await fetch(url(), { method: 'PUT', headers: { ...hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Update stalls', content: body, ...(sha ? { sha } : {}) }) });
    if (r.ok) { sha = (await r.json()).content.sha; lastError = ''; return; }
    if (r.status === 409 || r.status === 422) { sha = null; continue; }
    throw new Error('GitHub answered ' + r.status);
  }
  throw new Error('could not save after a retry');
}

/** Call after any change to stalls. Saves a few seconds later, one save at a time. */
export function queueSave(LIVE, delay = 3000) {
  if (!storeOn()) return;
  const at = Date.now() + delay;
  if (timer && due <= at) return; // an earlier save is already waiting and will carry this change too
  clearTimeout(timer); due = at;
  timer = setTimeout(() => { timer = null; due = 0; running = running.then(() => put(LIVE)).catch((e) => { lastError = e.message; console.log('Could not save stalls to storage: ' + e.message); }); }, delay);
}
export const flushSave = () => running;
