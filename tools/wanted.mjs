// The Wanted board: what shoppers asked for that no seller listed, kept anonymously so sellers can see unmet demand.
// It stores only: the item words, how often it was asked, a typical amount and unit, and the kind of buyer. No names, no contacts, no addresses.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const BUYERS = new Set(['home', 'shop', 'wholesaler', 'farm']);
const MAX_ENTRIES = 400, MAX_AGE = 30 * 864e5, PER_HOUR = 40, SAME_ASK_GAP = 10 * 60e3;
let file = '', entries = new Map(), loaded = false;
const asks = new Map(), seen = new Map();

const cleanWords = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const cleanUnit = (s) => String(s || '').toLowerCase().replace(/[^\p{L}]/gu, '').slice(0, 12);

export async function loadWanted(LIVE) {
  file = join(LIVE, 'wanted.json'); entries = new Map(); loaded = true;
  try { for (const e of JSON.parse(await readFile(file, 'utf8'))) entries.set(e.buyer + '|' + e.query, e); } catch { /* none yet */ }
}
async function save() { await mkdir(join(file, '..'), { recursive: true }); await writeFile(file, JSON.stringify([...entries.values()], null, 2)); }
const prune = () => {
  const now = Date.now();
  for (const [k, e] of entries) if (now - Date.parse(e.last) > MAX_AGE) entries.delete(k);
  if (entries.size > MAX_ENTRIES) for (const [k] of [...entries].sort((a, b) => Date.parse(a[1].last) - Date.parse(b[1].last)).slice(0, entries.size - MAX_ENTRIES)) entries.delete(k);
};

/** :returns: {ok, changed}. Ignores bad input, repeats from one visitor within 10 minutes, and floods. */
export async function addWanted(input, ip) {
  if (!loaded) return { ok: false, changed: false };
  const query = cleanWords(input && input.query), buyer = BUYERS.has(input && input.buyer) ? input.buyer : 'home';
  if (query.length < 2) return { ok: false, changed: false };
  const now = Date.now();
  const mine = (asks.get(ip) || []).filter((t) => now - t < 3600e3);
  if (mine.length >= PER_HOUR) { asks.set(ip, mine); return { ok: true, changed: false }; }
  const dupKey = ip + '|' + buyer + '|' + query;
  if (seen.has(dupKey) && now - seen.get(dupKey) < SAME_ASK_GAP) return { ok: true, changed: false };
  seen.set(dupKey, now); mine.push(now); asks.set(ip, mine);
  if (seen.size > 5000) for (const [k, t] of seen) if (now - t > SAME_ASK_GAP) seen.delete(k);
  const qty = Number(input.qty); const key = buyer + '|' + query;
  const e = entries.get(key) || { query, buyer, count: 0, qty: 0, unit: '', first: new Date(now).toISOString(), last: '' };
  e.count++; e.last = new Date(now).toISOString();
  if (qty > 0 && qty <= 100000) { e.qty = qty; e.unit = cleanUnit(input.unit); }
  entries.set(key, e); prune(); await save();
  return { ok: true, changed: true };
}

export function listWanted() {
  prune();
  return [...entries.values()].sort((a, b) => b.count - a.count || Date.parse(b.last) - Date.parse(a.last)).slice(0, 100).map(({ query, buyer, count, qty, unit, last }) => ({ query, buyer, count, qty, unit, last }));
}
