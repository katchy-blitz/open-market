// Trust signals for stalls made with Sell here. Open Market cannot check who someone is, so it does not invent a score.
// It shows facts a buyer can weigh: how long the stall has been listed, how often its prices and stock were updated,
// whether it gave an address and contact, whether it shows photos, how many different buyers reported it, and whether
// the site's owner has checked it by hand ("Checked by Open Market", set only with OPEN_MARKET_ADMIN_KEY).
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const REPORT_REASONS = { fake: 'Looks fake or a scam', no_goods: 'Took payment, no goods', wrong_info: 'Prices or stock are wrong', no_reply: 'Never replies', other: 'Something else' };
const REPORTS_NEEDED = 3; // different buyers, within 60 days, before a stall is shown as reported
const WINDOW = 60 * 864e5, DAY = 864e5;
let file = '', reports = {}, loaded = false; const perIp = new Map();

export async function loadReports(LIVE) {
  file = join(LIVE, 'reports.json'); reports = {}; loaded = true;
  try { reports = JSON.parse(await readFile(file, 'utf8')); } catch { /* none yet */ }
}
async function save() { await mkdir(join(file, '..'), { recursive: true }); await writeFile(file, JSON.stringify(reports, null, 2)); }
export const dropReports = async (id) => { if (reports[id]) { delete reports[id]; await save(); } };
const who = (ip, id) => createHash('sha256').update('om-report|' + id + '|' + ip).digest('hex').slice(0, 12); // only to stop one visitor reporting a stall twice; not an address

/** :returns: {ok, changed, reason?}. One report per visitor per stall, and a few per hour. */
export async function addReport(id, input, ip) {
  if (!loaded) return { ok: false, changed: false, reason: 'Reports are not available.' };
  const reason = REPORT_REASONS[input && input.reason] ? input.reason : null;
  if (!reason) return { ok: false, changed: false, reason: 'Choose what is wrong.' };
  const now = Date.now(); const a = (perIp.get(ip) || []).filter((t) => now - t < 3600e3);
  if (a.length >= 6) return { ok: false, changed: false, reason: 'Too many reports from this device for now. Try again later.' };
  const list = (reports[id] ||= []); const w = who(ip, id);
  if (list.some((r) => r.w === w && now - Date.parse(r.at) < WINDOW)) return { ok: true, changed: false, again: true };
  a.push(now); perIp.set(ip, a);
  list.push({ at: new Date(now).toISOString(), reason, note: String((input && input.note) || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140), w });
  if (list.length > 100) list.splice(0, list.length - 100);
  await save(); return { ok: true, changed: true };
}
export const reportsFor = (id) => (reports[id] || []).filter((r) => Date.now() - Date.parse(r.at) < WINDOW);
export const allReports = () => reports;
export const setReports = async (r) => { reports = r && typeof r === 'object' ? r : {}; if (loaded) await save(); };

/** The facts about one stall. `data` is its stored spec, items and history. */
export function trustOf(entry, data) {
  const now = Date.now(); const spec = (data && data.spec) || {}; const items = (data && data.items) || [];
  const hist = (data && data.history) || []; const updates = hist.filter((h) => h.kind !== 'created');
  const last = updates.length ? updates[updates.length - 1].at : entry.created;
  const rep = reportsFor(entry.id).length;
  const listedDays = Math.max(0, Math.floor((now - Date.parse(entry.created || now)) / DAY));
  const sinceUpdate = Math.floor((now - Date.parse(last || now)) / DAY);
  const verified = entry.verified ? { by: String(entry.verified.by || 'Open Market').slice(0, 40), at: entry.verified.at, note: String(entry.verified.note || '').slice(0, 140) } : null;
  let label = 'quiet';
  if (rep >= REPORTS_NEEDED) label = 'reported';
  else if (verified) label = 'verified';
  else if (listedDays < 7) label = 'new';
  else if (sinceUpdate <= 7 && updates.length >= 3) label = 'active';
  return {
    label, listed_since: entry.created || null, listed_days: listedDays, updates: updates.length, last_update: last || null, days_since_update: sinceUpdate,
    address: String((spec.profile && spec.profile.location) || '').slice(0, 160), has_contact: !!((spec.contact && (spec.contact.whatsapp || spec.contact.email))),
    photos: items.reduce((n, i) => n + ((i.images || []).length), 0), items: items.length, reports: rep, verified,
  };
}

/** Writes what an update changed into the stall's history (kept to the last 60 entries). */
export function noteHistory(data, kind) { const h = (data.history ||= []); h.push({ at: new Date().toISOString(), kind }); if (h.length > 60) h.splice(0, h.length - 60); }
