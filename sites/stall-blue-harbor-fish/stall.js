import { AgenticRuntime, createOpenAICompatModel, loadLlmConfig } from './runtime/agentic-runtime.js';
import { evaluateItem, nowFor, cleanText } from './freshness.js';
import { liveStockAction } from './live-stock.js';
import { openSettings } from './settings-ui.js';
import { loadPrefs, formatMoney } from './prefs.js';
import { ROLES } from './stall-kit.js';

const $ = (s) => document.querySelector(s);
const state = { manifest: null, inv: null, rt: null };

async function getJson(u) { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); for (const k of kids) e.append(k); return e; };
const money = (n) => formatMoney(n, state.inv.currency || 'USD', loadPrefs());

function badgeFor(ev, it) {
  if (ev.availability === 'available') return el('span', { className: 'badge ok', textContent: typeof it.qty === 'number' ? it.qty + ' ' + (it.unit || '') + ' in stock' : 'In stock' });
  if (ev.availability === 'unconfirmed') return el('span', { className: 'badge warn', textContent: 'Not confirmed recently' });
  if (ev.availability === 'insufficient') return el('span', { className: 'badge warn', textContent: 'Low stock' });
  return el('span', { className: 'badge bad', textContent: 'Sold out' });
}

function renderList() {
  const inv = state.inv; const now = nowFor(inv);
  const tbl = el('table', { className: 'items' });
  tbl.innerHTML = '<thead><tr><th>Item</th><th>Price</th><th>Minimum</th><th>Stock</th><th>Last confirmed</th></tr></thead>';
  const body = el('tbody');
  for (const it of inv.items) {
    const ev = evaluateItem(it, inv, now);
    const price = el('td', { className: 'price' }, money(it.price) + (it.unit ? ' per ' + cleanText(it.unit, 15) : ''));
    for (const t of it.tiers || []) price.append(el('div', { className: 'hint', textContent: money(t.price) + ' from ' + t.min_qty + (it.unit ? ' ' + cleanText(it.unit, 15) : '') }));
    if (ev.price_status !== 'current') price.append(el('div', { className: 'hint warnline', textContent: 'Price may have changed' }));
    const conf = el('td', { className: 'hint', textContent: 'Stock ' + ev.stock_age + ', price ' + ev.price_age + (ev.harvested ? '. Harvested ' + ev.harvested : '') });
    body.append(el('tr', {}, el('td', { textContent: cleanText(it.name, 60) }), price, el('td', { textContent: it.min_order ? it.min_order + ' ' + (it.unit || '') : '-' }), el('td', {}, badgeFor(ev, it)), conf));
  }
  tbl.append(body);
  $('#tab-list').replaceChildren(tbl);
}

function renderUpdate() {
  const inv = state.inv;
  $('#lim-stock').textContent = (inv.freshness && inv.freshness.stock_hours) || 24;
  $('#lim-price').textContent = (inv.freshness && inv.freshness.price_days) || 7;
  const rows = $('#update-rows'); rows.replaceChildren();
  rows.append(el('div', { className: 'urow head' }, el('span', { textContent: 'Item' }), el('span', { textContent: 'Quantity' }), el('span', { textContent: 'Price' }), el('span', { textContent: '' })));
  for (const it of inv.items) {
    const cb = el('input', { type: 'checkbox', checked: it.in_stock !== false && it.qty !== 0, id: 'in-' + it.id });
    const lab = el('label', { htmlFor: cb.id, textContent: ' ' + cleanText(it.name, 60) }); lab.style.margin = 0; lab.prepend(cb);
    const qty = el('input', { type: 'number', min: 0, step: 'any', value: typeof it.qty === 'number' ? it.qty : '', placeholder: 'Qty', id: 'q-' + it.id, ariaLabel: 'Quantity for ' + it.name });
    const price = el('input', { type: 'number', min: 0, step: 'any', value: it.price, id: 'p-' + it.id, ariaLabel: 'Price for ' + it.name });
    rows.append(el('div', { className: 'urow' }, lab, qty, price, el('span', { className: 'hint', textContent: it.unit || '' })));
  }
}

function buildUpdated() {
  const inv = structuredClone(state.inv);
  const at = new Date(inv.sample && inv.demo_now ? inv.demo_now : Date.now()).toISOString();
  for (const it of inv.items) {
    const on = $('#in-' + it.id).checked; const q = $('#q-' + it.id).value; const p = Number($('#p-' + it.id).value);
    it.in_stock = on; it.qty = on ? (q === '' ? undefined : Number(q)) : 0;
    if (p > 0 && p !== it.price) it.price = p;
    it.stock_checked_at = at; it.price_checked_at = at;
  }
  inv.last_checkin_at = at;
  return inv;
}

// The same live price list that other agents get when they call this seller's network.
function ownActions() {
  return { live_stock: liveStockAction(async () => ({ inv: state.inv, now: nowFor(state.inv), seller: state.manifest.name })) };
}

async function setupAsk() {
  const cfg = loadLlmConfig();
  $('#ask-note').textContent = cfg ? 'Answers use your own AI key (set in Settings).' : 'To ask this seller questions, add your own AI key in Settings. Browsing the price list needs no key.';
  const ni = state.manifest.networks[0];
  state.rt = await AgenticRuntime.create({ networkUrl: new URL(ni.hocon, location.href).href, linksUrl: 'links.json', frontMan: ni.front_man, actions: ownActions(), consent: async () => false });
  if (cfg && cfg.apiKey) state.rt.setModel(createOpenAICompatModel(cfg));
}

async function init() {
  try {
    state.manifest = await getJson('agent-manifest.json');
    state.inv = await getJson(state.manifest.extensions.open_market.inventory || 'inventory.json');
  } catch (e) { $('#stall-name').textContent = 'This page could not load'; $('#stall-sub').textContent = String(e.message); return; }
  const m = state.manifest; const ext = m.extensions.open_market; const prof = ext.profile || {};
  document.title = m.name;
  $('#stall-name').textContent = m.name;
  if (ext.sample) $('#stall-name').append(' ', el('span', { className: 'sample-tag', textContent: 'Sample seller' }));
  $('#role').textContent = ROLES[ext.role] || 'Seller';
  $('#stall-sub').textContent = [prof.location, prof.hours, prof.delivery].filter(Boolean).join('. ');
  renderList(); renderUpdate();
  document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[role=tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    for (const t of ['list', 'ask', 'update']) $('#tab-' + t).hidden = t !== b.dataset.tab;
  }));
  $('#btn-confirm').addEventListener('click', () => { state.inv = buildUpdated(); renderList(); renderUpdate(); $('#update-note').textContent = 'Confirmed for now. Download inventory.json and upload it to your site so buyers see it.'; });
  $('#btn-download').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(buildUpdated(), null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'inventory.json' });
    document.body.append(a); a.click(); a.remove();
  });
  $('#btn-settings').addEventListener('click', () => openSettings({ onChange: () => { renderList(); setupAsk().catch(() => {}); } }));
  $('#ask-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('#ask-input').value.trim(); if (!q) return;
    $('#ask-input').value = '';
    const log = $('#ask-log'); log.append(el('p', { className: 'u', textContent: q }));
    try {
      if (!state.rt || !state.rt.model) throw new Error('Add your AI key in Settings first.');
      log.append(el('p', { className: 'a', textContent: await state.rt.chat(q) }));
    } catch (e) { log.append(el('p', { className: 'a', textContent: e.message })); }
    log.scrollTop = log.scrollHeight;
  });
  setupAsk().catch(() => {});
}
init();
