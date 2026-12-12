// The seller's page. It shows the price list, lets the seller confirm today's stock, and exports one page
// object (App.page) that the assistant's actions call, so the buttons and the assistant follow the same rules.
import { describePriceList, checkAvailability } from './price-list.js';
import { evaluateItem, nowFor, cleanText, validateInventory } from './freshness.js';
import { loadPrefs, formatMoney } from './prefs.js';
import { openDisplaySettings } from './display-settings.js';

const ROLE_LABEL = { farm: 'Farm', fishery: 'Fishery', input_supplier: 'Farm supplies', wholesaler: 'Wholesaler', retailer: 'Retailer', other: 'Seller' };
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); for (const k of kids) e.append(k); return e; };

/** The seller's page logic. Holds the price list as the visitor currently sees it. */
export class StallPage {
  constructor(inv) {
    const problems = validateInventory(inv);
    if (problems.length) throw new Error('inventory.json is broken: ' + problems[0]);
    this.inv = inv;
    this.pageUrl = typeof location !== 'undefined' ? new URL('./', location.href).href : '';
  }

  /** The live price list, exactly what other agents get from this seller's bridge. */
  priceList(args = {}) {
    return describePriceList(this.inv, { query: args.query, qty: args.qty, now: nowFor(this.inv), pageUrl: this.pageUrl });
  }

  /** Whether this seller can supply an amount of one item now. Same answer other agents get from the bridge. */
  check(args = {}) {
    return checkAvailability(this.inv, { item: args.item, qty: args.qty, unit: args.unit }, { now: nowFor(this.inv), pageUrl: this.pageUrl });
  }

  /** Apply the seller's confirmation: every item gets a fresh check time. Returns the new inventory. */
  confirmToday(edits = {}) {
    const inv = structuredClone(this.inv);
    const at = new Date(nowFor(inv)).toISOString();
    for (const it of inv.items) {
      const e = edits[it.id]; if (!e) continue;
      it.in_stock = !!e.in_stock; it.qty = e.in_stock ? e.qty : 0;
      if (e.price > 0) it.price = e.price;
      it.stock_checked_at = at; it.price_checked_at = at;
    }
    inv.last_checkin_at = at;
    return inv;
  }
}

/** Renders the page and creates the one StallPage. */
export class App {
  static page = null;

  static money(n) { return formatMoney(n, App.page.inv.currency || 'USD', loadPrefs()); }

  static badge(ev, it) {
    if (ev.availability === 'available') return el('span', { className: 'badge ok', textContent: typeof it.qty === 'number' ? it.qty + ' ' + (it.unit || '') + ' in stock' : 'In stock' });
    if (ev.availability === 'unconfirmed') return el('span', { className: 'badge warn', textContent: 'Not confirmed recently' });
    if (ev.availability === 'insufficient') return el('span', { className: 'badge warn', textContent: 'Low stock' });
    return el('span', { className: 'badge bad', textContent: 'Sold out' });
  }

  static showPhoto(url, label) {
    let d = document.querySelector('#photo-dialog');
    if (!d) { d = el('dialog', { id: 'photo-dialog', className: 'photo-dialog' }); d.setAttribute('aria-label', 'Photo'); d.innerHTML = '<img alt=""><p></p><form method="dialog"><button>Close</button></form>'; d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); document.body.append(d); }
    const im = d.querySelector('img'); im.src = url; im.alt = label; d.querySelector('p').textContent = label; if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  static renderList() {
    const inv = App.page.inv; const now = nowFor(inv);
    const tbl = el('table', { className: 'items' });
    tbl.innerHTML = '<thead><tr><th>Item</th><th>Price</th><th>Minimum</th><th>Stock</th><th>Last confirmed</th></tr></thead>';
    const body = el('tbody');
    for (const it of inv.items) {
      const ev = evaluateItem(it, inv, now);
      const price = el('td', { className: 'price' }, App.money(it.price) + (it.unit ? ' per ' + cleanText(it.unit, 15) : ''));
      for (const t of it.tiers || []) price.append(el('div', { className: 'hint', textContent: App.money(t.price) + ' from ' + t.min_qty + (it.unit ? ' ' + cleanText(it.unit, 15) : '') }));
      if (ev.price_status !== 'current') price.append(el('div', { className: 'hint warnline', textContent: 'Price may have changed' }));
      const conf = el('td', { className: 'hint', textContent: 'Stock ' + ev.stock_age + ', price ' + ev.price_age + (ev.harvested ? '. Harvested ' + ev.harvested : '') });
      const nameCell = el('td', {}); for (const u of (it.images || []).slice(0, 1)) { const b = el('button', { className: 'thumb', type: 'button' }); b.setAttribute('aria-label', 'View photo: ' + cleanText(it.name, 60)); const im = el('img', { alt: '', loading: 'lazy', width: 44, height: 44, src: new URL(u, location.href).href }); b.append(im); b.addEventListener('click', () => App.showPhoto(im.src, cleanText(it.name, 60))); nameCell.append(b); } nameCell.append(cleanText(it.name, 60));
      body.append(el('tr', {}, nameCell, price, el('td', { textContent: it.min_order ? it.min_order + ' ' + (it.unit || '') : '-' }), el('td', {}, App.badge(ev, it)), conf));
    }
    tbl.append(body);
    $('#tab-list').replaceChildren(tbl);
    const stale = inv.items.filter((it) => evaluateItem(it, inv, now).availability === 'unconfirmed').length;
    const fresh = $('#stall-fresh');
    fresh.className = 'fresh ' + (stale ? 'warn' : 'ok');
    fresh.textContent = stale ? stale + ' of ' + inv.items.length + ' items not confirmed recently. Agents will not treat them as available.' : 'All ' + inv.items.length + ' items confirmed recently.';
  }

  static async start() {
    let inv;
    try {
      const res = await fetch('inventory.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('inventory.json answered ' + res.status);
      inv = await res.json();
      App.page = new StallPage(inv);
    } catch (e) { $('#stall-name').textContent = 'This page could not load'; $('#stall-sub').textContent = String(e.message); return; }
    const s = inv.seller || {}; const prof = s.profile || {};
    document.title = cleanText(s.name, 60) + ' | Open Market';
    $('#stall-name').textContent = cleanText(s.name, 60);
    if (inv.sample) $('#stall-name').append(' ', el('span', { className: 'sample-tag', textContent: 'Sample seller' }));
    $('#role').textContent = ROLE_LABEL[s.role] || 'Seller';
    $('#stall-sub').textContent = [prof.location, prof.hours, prof.delivery].filter(Boolean).join('. ');
    $('#assistant-heading').textContent = 'Ask ' + cleanText(s.name, 60);
    if ((s.suppliers || []).length) $('#assistant-intro').textContent += ' It can also ask ' + s.suppliers.map((x) => x.name).join(' and ') + ' where its stock comes from.';
    $('#cur-chip').textContent = loadPrefs().currency;
    App.renderList();
    $('#btn-settings').addEventListener('click', () => openDisplaySettings({ showChannel: false, onChange: () => { $('#cur-chip').textContent = loadPrefs().currency; App.renderList(); } }));
  }
}

// Start only in a browser. The page object must exist before site-actions.js registers the actions.
if (typeof window !== 'undefined') await App.start();
