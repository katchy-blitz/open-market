// The Open Market page. It shows the market, takes a shopping list, compares sellers and prepares order
// requests. It exports one page object (App.page) that the assistant's actions call, so the page's buttons
// and the assistant follow the same rules.
import { parsePriceList, slugify, ROLES } from './stall-kit.js';
import { createMarket, BUYER_ROLES, BUYER_LABEL, ROLE_PLURAL, TRUST_TEXT } from './market-core.js';
import { parseWants } from './wants.js';
import { cleanText } from './freshness.js';
import { loadPrefs, savePrefs, ensureRates, loadRates, CURRENCIES, CHANNELS } from './prefs.js';

const DAY = 864e5;
export const SAFETY = 'Before you pay: check this seller is genuine. Look at their address, ask for photos or a call, and prefer paying on delivery or a small deposit. Open Market does not handle payments and cannot recover money you send.';
const BASE = Date.parse('2026-12-12T09:00:00Z'); // the sample sellers' "today"
const ROLE_LABEL = { farm: 'Farm', fishery: 'Fishery', input_supplier: 'Farm supplies', wholesaler: 'Wholesaler', retailer: 'Retailer', other: 'Seller' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };


// ---- product photos ----
const PHOTO_MAX_BYTES = 80 * 1024;
/** Shrinks a photo in the browser to a small JPEG (about 30 to 60 KB) and returns it as a data URL. */
export async function shrinkPhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); }
  catch { bmp = await new Promise((ok, no) => { const img = new Image(); img.onload = () => ok(img); img.onerror = () => no(new Error('This file is not a photo the browser can read.')); img.src = URL.createObjectURL(file); }); }
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  for (const [side, q] of [[560, 0.72], [480, 0.6], [400, 0.5], [320, 0.45]]) {
    const k = Math.min(1, side / Math.max(w0, h0)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q); if (url.length * 0.75 <= PHOTO_MAX_BYTES) return url;
  }
  throw new Error('That photo is still too large after shrinking. Try another one.');
}

/** Opens a photo larger, in a dialog. */
export function showPhoto(url, label) {
  let d = document.querySelector('#photo-dialog');
  if (!d) {
    d = document.createElement('dialog'); d.id = 'photo-dialog'; d.className = 'photo-dialog'; d.setAttribute('aria-label', 'Photo');
    d.innerHTML = '<img alt=""><p class="cap"></p><form method="dialog"><button class="quiet">Close</button></form>';
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  const img = d.querySelector('img'); img.src = url; img.alt = label || 'Product photo'; d.querySelector('.cap').textContent = label || '';
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
}

/** A small product photo that opens larger when pressed. */
export function thumb(url, label) {
  const b = el('button', 'thumb'); b.type = 'button'; b.setAttribute('aria-label', 'View photo: ' + label);
  const i = el('img'); i.src = url; i.alt = ''; i.loading = 'lazy'; i.width = 44; i.height = 44; b.append(i);
  b.addEventListener('click', (e) => { e.stopPropagation(); showPhoto(url, label); });
  return b;
}

/** The market's logic with a face on it. Everything the assistant may do goes through these methods. */
export class MarketPage {
  constructor({ sellers, fetchJson, ui }) {
    this.sellers = sellers;
    this.ui = ui || {};
    this.buyer = 'home';
    this.clock = { offset: 0 };
    this.overrides = {};
    this.reviewed = null; // the order the visitor last saw in the confirmation dialog
    this.core = createMarket({ sellers, fetchJson, clock: this.clock, overrides: this.overrides, getPrefs: loadPrefs, getBuyer: () => this.buyer, onSeller: (i) => this.ui.seller && this.ui.seller(i) });
  }

  sellerIds() { return this.sellers.map((s) => s.id); }

  setBuyer(b) { if (BUYER_ROLES[b]) this.buyer = b; if (this.ui.buyer) this.ui.buyer(this.buyer); }

  async listSellers() {
    const list = await this.core.listSellers();
    const pages = Object.fromEntries(this.sellers.map((s) => [s.id, s.base]));
    return { buyer: this.buyer, sellers: list.map((s) => ({ ...s, page: pages[s.seller_id] })) };
  }

  /** Compare a shopping list and show the result on the page. */
  async compare(wants, buyer) {
    if (buyer) this.setBuyer(buyer);
    const result = await this.core.compare(wants, this.buyer);
    if (this.ui.comparison) this.ui.comparison(result, wants);
    this.noteWanted(result, wants);
    return result;
  }

  /** What an order for one seller would be, right now. Changes nothing. */
  checkOrder(args) { return this.core.checkOrder(args); }

  /** Remember what the visitor saw, so the order that runs is the order they agreed to. */
  async review(args) {
    const check = await this.core.checkOrder(args);
    this.reviewed = check.ok ? { seller_id: check.seller_id, total: check.total } : null;
    return check;
  }

  /** Prepare the message to the seller and show it with a send button. Nothing is sent from here. */
  async prepareOrder(args) {
    const check = await this.core.checkOrder(args);
    if (!check.ok) return check;
    const seen = this.reviewed; this.reviewed = null;
    if (seen && seen.seller_id === check.seller_id && Math.abs(seen.total - check.total) > 0.005) {
      return { ok: false, reason: 'The price list changed while you were deciding. Compare again to see the new total.' };
    }
    if (this.ui.request) this.ui.request(check);
    return { ok: true, status: 'request_prepared', seller: check.seller, sample: check.sample, total_text: check.total_text, channel: check.channel, flags: check.flags, safety: SAFETY, note: 'Tell the buyer to check the seller is genuine before paying anything (address, photos or a call, pay on delivery or a small deposit). The request is on the page under "Your requests". The visitor presses its send button to send it. The seller confirms by replying. Nothing is paid or placed yet.' };
  }

  /** Items no seller listed are kept anonymously (words, amount, kind of buyer only), so sellers can see what is wanted. */
  noteWanted(result, wants) {
    if (typeof fetch !== 'function' || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return;
    for (const q of (result && result.not_found) || []) {
      const w = (wants || []).find((x) => x.query === q) || {};
      fetch('/api/wanted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q, qty: w.qty, unit: w.unit, buyer: this.buyer }) }).catch(() => {});
    }
  }

  advanceDays(n) { this.clock.offset += n * DAY; }
  soldOut(sellerId, itemId) { (this.overrides[sellerId] ||= {})[itemId] = 'sold_out'; }
  reset() { this.clock.offset = 0; for (const k of Object.keys(this.overrides)) delete this.overrides[k]; this.reviewed = null; }
}

/** Small icon set for the rail (24x24, stroke). */
const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  bag: '<path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  store: '<path d="M3 9l2-5h14l2 5"/><path d="M4 9v11h16V9"/><path d="M3 9c0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
};
const icon = (n) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[n] + '</svg>';
const RAIL = [
  { id: 'market', label: 'Market', icon: 'home' }, { id: 'requests', label: 'Requests', icon: 'bag' }, { id: 'history', label: 'History', icon: 'clock' },
  { id: 'account', label: 'Account', icon: 'user' }, { id: 'settings', label: 'Settings', icon: 'gear' }, { spacer: true },
  { id: 'sell', label: 'Sell here', icon: 'store' }, { id: 'about', label: 'About', icon: 'info' },
];
const CHIPS = {
  home: [['Dinner for six: salmon, eggs, tomatoes', 'Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes'], ['A big party: 40 kg of tomatoes', 'A big party: 40 kg tomatoes']],
  shop: [['Restock a shop: 200 kg tomatoes, 50 kg potatoes', 'Restocking my shop: 200 kg tomatoes and 50 kg potatoes']],
  wholesaler: [['Restock my wholesale: 500 kg tomatoes, 1000 kg potatoes', 'Restock my wholesale: 500 kg tomatoes and 1000 kg potatoes']],
  farm: [['Farm: fertilizer and layer feed', 'I need 30 bags of fertilizer and 40 bags of layer feed']],
};
const WHO = {
  home: 'You buy from retailers. You can also buy from a wholesaler, but only if you order at least its bulk minimum.',
  shop: 'You buy in bulk from wholesalers. Farms and fisheries sell to wholesalers, not to shops.',
  wholesaler: 'You buy from the farms and fisheries that produce the goods.',
  farm: 'You buy feed, fertilizer, seed and equipment from farm suppliers.',
};
const TIERS = [
  { roles: ['farm', 'fishery'], title: 'Farms and fisheries', rule: 'Sell to wholesalers' },
  { roles: ['wholesaler'], title: 'Wholesalers', rule: 'Sell in bulk to shops and kitchens' },
  { roles: ['retailer'], title: 'Retailers', rule: 'Sell to households' },
  { roles: ['input_supplier'], title: 'Farm suppliers', rule: 'Sell feed and supplies to farms', cls: 'inputs' },
];
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage may be blocked */ } };

/** The page: renders and wires events. */
export class App {
  static page = null;
  static state = { managing: null, adding: false, busy: false, requests: [], drawer: null, session: null, lastCount: 0, timer: 0 };

  // ---- the market, laid out as the chain: one button per group, stalls open underneath ----
  static fresh = new Map();   // seller id -> latest freshness info
  static open = new Set();    // groups currently open
  static shown = {};          // how many stalls each group shows
  static filter = {};         // text filter per group
  static PAGE = 8;

  static renderChain() {
    const box = $('#chain'); box.replaceChildren();
    for (const t of TIERS) {
      const key = t.roles[0]; const list = App.page.sellers.filter((x) => t.roles.includes(x.role));
      const b = el('button', 'tierbtn' + (t.cls ? ' ' + t.cls : '')); b.type = 'button'; b.dataset.tier = key;
      b.setAttribute('aria-expanded', String(App.open.has(key)));
      b.append(el('strong', '', t.title), el('span', 'rule', t.rule), el('span', 'count', list.length + (list.length === 1 ? ' stall' : ' stalls')), el('span', 'tiersum', ''), el('span', 'chev', ''));
      b.addEventListener('click', () => { App.open.has(key) ? App.open.delete(key) : App.open.add(key); App.renderChain(); });
      box.append(b);
    }
    App.renderTierSummaries(); App.renderTierPanel();
  }

  static renderTierSummaries() {
    for (const t of TIERS) {
      const list = App.page.sellers.filter((x) => t.roles.includes(x.role));
      const infos = list.map((s) => App.fresh.get(s.id)); const el0 = document.querySelector('.tierbtn[data-tier="' + t.roles[0] + '"] .tiersum'); if (!el0) continue;
      if (infos.some((i) => !i)) { el0.textContent = 'Checking stock'; el0.className = 'tiersum load'; }
      else if (infos.some((i) => i.error)) { el0.textContent = 'Some stalls unreachable'; el0.className = 'tiersum warn'; }
      else { const n = infos.filter((i) => i.unconfirmed).length; el0.textContent = n ? n + (n === 1 ? ' stall needs a stock check' : ' stalls need a stock check') : 'All stock confirmed recently'; el0.className = 'tiersum ' + (n ? 'warn' : 'ok'); }
    }
  }

  static renderTierPanel() {
    const panel = $('#tierpanel'); panel.replaceChildren();
    const openTiers = TIERS.filter((t) => App.open.has(t.roles[0]));
    panel.hidden = !openTiers.length;
    for (const t of openTiers) {
      const key = t.roles[0]; const all = App.page.sellers.filter((x) => t.roles.includes(x.role));
      const q = (App.filter[key] || '').toLowerCase(); const list = all.filter((x) => !q || x.name.toLowerCase().includes(q));
      const n = App.shown[key] || App.PAGE;
      const sec = el('section', 'tiergroup'); sec.append(el('h3', '', t.title));
      if (all.length > App.PAGE) {
        const f = el('input'); f.type = 'search'; f.placeholder = 'Find a stall by name'; f.value = App.filter[key] || ''; f.setAttribute('aria-label', 'Find a stall in ' + t.title);
        f.addEventListener('input', () => { App.filter[key] = f.value; App.renderTierPanel(); const g = [...document.querySelectorAll('.tiergroup input')].find((i) => i.getAttribute('aria-label') === 'Find a stall in ' + t.title); if (g) { g.focus(); g.setSelectionRange(g.value.length, g.value.length); } });
        sec.append(f);
      }
      const grid = el('div', 'stalls');
      for (const s of list.slice(0, n)) grid.append(App.stallCard(s));
      sec.append(grid);
      if (!list.length) sec.append(el('p', 'hint', 'No stall matches that name.'));
      if (list.length > n) { const m = el('button', 'quiet', 'Show ' + Math.min(App.PAGE, list.length - n) + ' more (' + (list.length - n) + ' hidden)'); m.type = 'button'; m.addEventListener('click', () => { App.shown[key] = n + App.PAGE; App.renderTierPanel(); }); sec.append(m); }
      panel.append(sec);
    }
  }

  static stallCard(s) {
    const card = el('article', 'seller'); card.dataset.role = s.role; card.dataset.id = s.id;
    const aw = el('div', 'awning'); aw.setAttribute('aria-hidden', 'true');
    const inn = el('div', 'in');
    const link = el('a', 'visit', 'Open its page'); link.href = s.base; link.target = '_blank'; link.rel = 'noopener noreferrer';
    const info = App.fresh.get(s.id);
    const state = el('span', 'state load', 'Checking stock');
    inn.append(el('h4', '', s.name), s.sample ? el('span', 'sample-tag', 'Sample') : '', el('span', 'kind', ROLE_LABEL[s.role] || 'Seller'), state, link);
    if (s.trust) inn.append(App.trustBlock(s));
    card.append(aw, inn);
    if (info) App.paintState(state, info);
    return card;
  }

  /** What a buyer can weigh about a stall made with Sell here: plain facts, a plain label, and a way to report it. */
  static trustBlock(s) {
    const t = s.trust; const box = el('details', 'trust t-' + t.label);
    box.append(el('summary', '', TRUST_TEXT[t.label] || 'Seller facts'));
    const ago = (d) => (d === null || d === undefined ? 'never' : d === 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago');
    const ul = el('ul', 'plain small');
    const fact = (x) => ul.append(el('li', '', x));
    fact('On Open Market for ' + (t.listed_days === 0 ? 'less than a day' : t.listed_days + (t.listed_days === 1 ? ' day' : ' days')) + '.');
    fact('Prices or stock updated ' + t.updates + (t.updates === 1 ? ' time' : ' times') + (t.updates ? ', last ' + ago(t.days_since_update) : '') + '.');
    fact(t.address ? 'Address given: ' + t.address : 'No address given.');
    fact(t.has_contact ? 'Contact given (WhatsApp or email).' : 'No contact given.');
    fact(t.photos ? t.photos + (t.photos === 1 ? ' product photo.' : ' product photos.') : 'No product photos yet.');
    fact(t.reports ? 'Reported by ' + t.reports + ' different ' + (t.reports === 1 ? 'buyer' : 'buyers') + '.' : 'No reports from buyers.');
    fact(t.verified ? 'Checked by Open Market' + (t.verified.note ? ': ' + t.verified.note : '.') : 'Open Market has not checked who this seller is.');
    box.append(ul, el('p', 'hint small', 'These are facts, not a guarantee. Check the seller yourself before you pay.'));
    const rp = el('details', 'report'); rp.append(el('summary', '', 'Report this seller'));
    const f = el('form'); f.innerHTML = '<label>What is wrong <select class="rp-reason"><option value="fake">Looks fake or a scam</option><option value="no_goods">Took payment, no goods</option><option value="wrong_info">Prices or stock are wrong</option><option value="no_reply">Never replies</option><option value="other">Something else</option></select></label><label>Details (optional, no personal information) <input class="rp-note" maxlength="140"></label><div class="row"><button type="submit">Send report</button></div><p class="hint rp-msg" role="status"></p>';
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); const m = f.querySelector('.rp-msg'); m.textContent = 'Sending...';
      try { const r = await fetch('/api/stalls/' + encodeURIComponent(s.id) + '/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: f.querySelector('.rp-reason').value, note: f.querySelector('.rp-note').value }) }).then((x) => x.json()); m.textContent = r.ok ? (r.thanks || 'Thank you.') : (r.reason || 'Could not send the report.'); }
      catch { m.textContent = 'Could not send the report. Check your connection.'; }
    });
    rp.append(f); box.append(rp); return box;
  }

  static paintState(st, info) {
    if (info.error) { st.className = 'state warn'; st.textContent = 'Could not reach this seller'; return; }
    st.className = 'state ' + (info.unconfirmed ? 'warn' : 'ok');
    st.textContent = info.unconfirmed ? info.unconfirmed + ' of ' + info.items + ' items not confirmed recently' : 'All ' + info.items + ' items confirmed recently';
  }

  static updateSeller(info) {
    App.fresh.set(info.id, info);
    const st = document.querySelector('.seller[data-id="' + info.id + '"] .state'); if (st) App.paintState(st, info);
    App.renderTierSummaries();
  }

  static markUnreachable() {
    for (const x of App.page.sellers) if (!App.fresh.has(x.id)) App.fresh.set(x.id, { id: x.id, error: true });
    document.querySelectorAll('.seller .state.load').forEach((st) => { st.className = 'state warn'; st.textContent = 'Could not reach this seller'; });
    App.renderTierSummaries();
  }

  // ---- buyer type, chips ----
  static renderBuyer(b) {
    $('#who').textContent = WHO[b];
    const chips = $('#chips'); chips.replaceChildren();
    for (const [label, q] of CHIPS[b]) {
      const c = el('button', 'chip', label); c.type = 'button'; c.dataset.q = q; c.dataset.buyer = b;
      c.addEventListener('click', () => { $('#want-input').value = q; App.submitList(q, b); });
      chips.append(c);
    }
  }

  // ---- comparison ----
  static renderComparison(r) {
    const box = $('#results'); box.replaceChildren();
    if (!r.ok) { box.append(el('p', 'msg err', r.reason)); return; }
    for (const it of r.by_item || []) {
      const sec = el('section', 'byitem'); sec.append(el('h3', '', 'Price check: ' + it.qty + (it.unit ? ' ' + it.unit : '') + ' ' + it.want));
      if (!it.options.length) sec.append(el('p', 'hint', 'No seller can supply this to you right now.'));
      else {
        const tb = el('table', 'cmp'); tb.innerHTML = '<thead><tr><th>Seller</th><th>Price</th><th>Your total</th><th>Stock</th></tr></thead>';
        const body = el('tbody');
        for (const o of it.options) {
          const tr = el('tr', o.best ? 'best' : ''); const nm = el('td', '', o.seller); if (o.image) nm.prepend(thumb(o.image, o.item + ' from ' + o.seller)); if (o.best) nm.append(' ', el('span', 'best-tag', 'Best')); if (o.sample) nm.append(' ', el('span', 'sample-tag', 'Sample')); if (o.trust_label) nm.append(' ', el('span', 'trust-tag t-' + o.trust_label, TRUST_TEXT[o.trust_label]));
          const firm = o.availability === 'available' && o.price_status === 'current';
          tr.append(nm, el('td', '', o.unit_price_text), el('td', '', o.line_total_text + (o.qty !== it.qty || o.unit !== it.unit ? ' (' + o.qty + ' ' + o.unit + ')' : '')), el('td', firm ? 'ok' : 'warn', firm ? 'Confirmed ' + o.stock_confirmed : o.availability === 'available' ? 'Price may have changed' : 'Not confirmed recently'));
          body.append(tr);
        }
        tb.append(body); sec.append(tb);
      }
      if (it.not_offered.length) { const ul = el('ul', 'plain small'); for (const n of it.not_offered) ul.append(el('li', '', n.seller + ': ' + n.reason)); sec.append(ul); }
      box.append(sec);
    }
    if (r.orders.length) box.append(el('h3', 'basket-h', r.orders.length > 1 ? 'Your best basket, split by seller' : 'Your best basket'));
    if (!r.orders.length) box.append(el('p', 'msg a', 'No seller can supply that to this kind of buyer right now.' + (r.skipped.length ? ' See why below.' : '')));
    for (const o of r.orders) {
      const card = el('article', 'order'); card.dataset.seller = o.seller_id;
      const aw = el('div', 'awning'); aw.setAttribute('aria-hidden', 'true');
      const inn = el('div', 'in');
      const h = el('h3', '', o.seller); if (o.sample) h.append(' ', el('span', 'sample-tag', 'Sample')); if (o.trust_label) h.append(' ', el('span', 'trust-tag t-' + o.trust_label, TRUST_TEXT[o.trust_label]));
      inn.append(h);
      for (const l of o.lines) {
        const row = el('div', 'order-line'); const lbl = el('span', 'lbl', l.qty + ' ' + l.unit + ' ' + l.item + ' at ' + l.unit_price_text); if (l.image) lbl.prepend(thumb(l.image, l.item + ' from ' + o.seller)); row.append(lbl, el('b', '', l.line_total_text)); inn.append(row);
        const badges = el('div', 'badges');
        badges.append(el('span', 'badge ' + (l.availability === 'available' && l.price_status === 'current' ? 'ok' : 'warn'), l.availability === 'available' ? (l.price_status === 'current' ? 'Stock and price confirmed ' + l.stock_confirmed : 'Price may have changed') : 'Stock not confirmed recently'));
        if (l.price_break_applied) badges.append(el('span', 'badge ok', 'Bulk price applied'));
        inn.append(badges);
        if (l.note) inn.append(el('p', 'hint', l.note));
      }
      const tot = el('div', 'order-line total'); tot.append(el('span', '', 'Total'), el('b', '', o.total_text)); inn.append(tot);
      const btn = el('button', '', 'Prepare request for ' + o.seller);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const res = await App.page.prepareOrder({ seller_id: o.seller_id, lines: o.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })) });
        if (!res.ok) { btn.disabled = false; inn.append(el('p', 'msg err', res.reason)); } else btn.textContent = 'Request prepared. See Requests.';
      });
      inn.append(btn); card.append(aw, inn); box.append(card);
    }
    if (r.orders.length > 1) box.append(el('p', 'grand', 'All together: ' + r.grand_total_text));
    if (r.orders.length) box.append(el('p', 'safety', SAFETY));
    if (r.skipped.length) {
      const d = el('details', 'why'); d.append(el('summary', '', 'Why not the others'));
      const ul = el('ul', 'plain small'); for (const s of r.skipped) ul.append(el('li', '', s.seller + ' for ' + s.want + ': ' + s.reason));
      d.append(ul); box.append(d);
    }
    if (r.not_found.length) box.append(el('p', 'msg err', 'No seller has: ' + r.not_found.join(', ') + '. The market keeps an anonymous note of this, with no personal details, so sellers can see what buyers want.'));
    if (r.unreachable.length) box.append(el('p', 'msg err', 'Could not read: ' + r.unreachable.map((u) => u.seller_id).join(', ') + '.'));
    if (r.other_kinds_hidden.length) box.append(el('p', 'hint', 'Not shown, because they do not sell to this kind of buyer: ' + r.other_kinds_hidden.join(', ') + '.'));
  }

  static async submitList(text, buyer) {
    if (App.state.busy) return;
    const wants = parseWants(text);
    const bare = wants.find((w) => w.needs_product);
    if (bare) { $('#results').replaceChildren(el('p', 'msg err', 'What is in the ' + bare.qty + ' ' + (bare.unit || 'bags') + '? Add the product, for example: ' + bare.qty + ' ' + (bare.unit || 'bags') + ' of rice.')); return; }
    if (!wants.length) { $('#results').replaceChildren(el('p', 'msg err', 'Write what you need, with amounts. For example: 2 kg salmon, 1 dozen eggs.')); return; }
    App.state.busy = true; $('#btn-compare').disabled = true;
    $('#results').replaceChildren(el('p', 'hint', "Reading each seller's live price list..."));
    try { await App.page.compare(wants, buyer); }
    catch (e) { $('#results').replaceChildren(el('p', 'msg err', 'Something went wrong: ' + e.message)); }
    finally { App.state.busy = false; $('#btn-compare').disabled = false; }
  }

  // ---- requests (kept in the Requests panel) ----
  static addRequest(r) {
    App.state.requests.unshift(r);
    App.updateBadge(); App.openDrawer('requests');
  }
  static updateBadge() {
    const b = document.querySelector('#rail [data-section=requests] .badge-n'); const n = App.state.requests.length;
    if (b) { b.textContent = n; b.hidden = !n; }
  }
  static requestCard(r) {
    const card = el('div', 'req'); const aw = el('div', 'awning'); aw.setAttribute('aria-hidden', 'true'); card.append(aw);
    const inn = el('div', 'in');
    const h = el('h3', '', r.seller); if (r.sample) h.append(' ', el('span', 'sample-tag', 'Sample'));
    inn.append(h, el('p', '', 'Total ' + r.total_text + '. The seller confirms by replying.'));
    const shots = (r.lines || []).filter((l) => l.image); if (shots.length) { const row = el('div', 'thumbs'); for (const l of shots) row.append(thumb(l.image, l.name + ' from ' + r.seller)); inn.append(row); }
    for (const f of r.flags) inn.append(el('p', 'flag', f));
    inn.append(el('p', 'safety', SAFETY));
    const btns = el('div', 'btns');
    const a = el('a', 'send', 'Send by ' + (r.channel === 'WhatsApp' ? 'WhatsApp' : r.channel.toLowerCase())); a.href = r.link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    const c = el('button', 'quiet', 'Copy message');
    c.addEventListener('click', async () => { try { await navigator.clipboard.writeText(r.message); c.textContent = 'Copied'; } catch { c.textContent = 'Copy failed'; } });
    btns.append(a, c); inn.append(btns); card.append(inn); return card;
  }

  // ---- profiles on this device ----
  static profiles() { return load('openmarket.profiles.v1', { active: null, list: [] }); }
  static activeProfile() { const p = App.profiles(); return p.list.find((x) => x.id === p.active) || null; }

  // ---- chat history, kept on this device ----
  static watchChat() {
    const find = () => document.querySelector('#ns-msgs');
    const attach = () => {
      const msgs = find(); if (!msgs) return false;
      const snap = () => {
        const nodes = [...msgs.querySelectorAll('.ns-msg.user, .ns-msg.bot:not(.ns-turn-status):not(.ns-consent):not(.ns-linker)')];
        const list = nodes.filter((n, i) => !(n.classList.contains('bot') && i === 0)).map((n) => ({ r: n.classList.contains('user') ? 'u' : 'a', t: n.innerText.trim().slice(0, 1500) })).filter((m) => m.t);
        if (list.length < App.state.lastCount) App.state.session = null; // "New chat" cleared the conversation
        App.state.lastCount = list.length;
        if (!list.some((m) => m.r === 'u')) return;
        const all = load('openmarket.history.v1', []);
        if (!App.state.session) App.state.session = { id: 's' + Date.now(), started: new Date().toISOString() };
        const rec = { ...App.state.session, title: list.find((m) => m.r === 'u').t.slice(0, 70), messages: list.slice(0, 40) };
        const next = [rec, ...all.filter((x) => x.id !== rec.id)].slice(0, 30);
        save('openmarket.history.v1', next);
        if (App.state.drawer === 'history') App.renderDrawer();
      };
      new MutationObserver(() => { clearTimeout(App.state.timer); App.state.timer = setTimeout(snap, 700); }).observe(msgs, { childList: true, subtree: true, characterData: true });
      return true;
    };
    if (!attach()) { let n = 0; const iv = setInterval(() => { if (attach() || ++n > 40) clearInterval(iv); }, 500); }
  }

  // ---- rail and drawer ----
  static buildRail() {
    const rail = $('#rail'); rail.append(el('div', 'logo')); rail.firstChild.innerHTML = '<img src="logo-mark.svg" alt="" width="34" height="34">';
    rail.firstChild.setAttribute('aria-hidden', 'true');
    const tg = el('button', 'rail-toggle'); tg.type = 'button'; tg.id = 'rail-toggle';
    const setOpen = (open) => { document.body.classList.toggle('rail-open', open); tg.setAttribute('aria-expanded', String(open)); tg.title = open ? 'Collapse the side panel' : 'Expand the side panel'; tg.setAttribute('aria-label', tg.title); tg.innerHTML = icon(open ? 'left' : 'right') + '<span>Collapse</span>'; try { localStorage.setItem('openmarket.rail', open ? 'open' : 'closed'); } catch { /* storage may be blocked */ } };
    let pref = null; try { pref = localStorage.getItem('openmarket.rail'); } catch { /* ignore */ }
    setOpen(pref ? pref === 'open' : window.innerWidth > 1000);
    tg.addEventListener('click', () => setOpen(!document.body.classList.contains('rail-open')));
    rail.append(tg);
    for (const it of RAIL) {
      if (it.spacer) { rail.append(el('div', 'spacer')); continue; }
      const b = el('button'); b.type = 'button'; b.dataset.section = it.id; b.setAttribute('aria-pressed', 'false'); b.title = it.label; b.setAttribute('aria-label', it.label);
      b.innerHTML = icon(it.icon) + '<span>' + it.label + '</span>';
      if (it.id === 'requests') { const n = el('span', 'badge-n', '0'); n.hidden = true; b.append(n); }
      b.addEventListener('click', () => { if (it.id === 'market') { App.closeDrawer(); window.scrollTo({ top: 0, behavior: 'smooth' }); } else if (App.state.drawer === it.id) App.closeDrawer(); else App.openDrawer(it.id); });
      rail.append(b);
    }
    $('#drawer-close').addEventListener('click', App.closeDrawer); $('#scrim').addEventListener('click', App.closeDrawer); App.markRail();
  }
  static setTech(on) { document.body.classList.toggle('tech-view', on); try { localStorage.setItem('openmarket.tech', on ? '1' : '0'); } catch { /* storage may be blocked */ } }
  static openDrawer(id) {
    const was = App.state.drawer;
    if (!was) App.state.returnFocus = document.activeElement;
    App.state.drawer = id; App.renderDrawer(); $('#drawer').hidden = false; document.body.classList.add('has-drawer'); App.markRail();
    // Keyboard and screen-reader users land inside the panel; Escape and Tab behave as in any dialog.
    if (!was) setTimeout(() => $('#drawer').focus(), 30);
    if (!App.state.trap) {
      App.state.trap = (e) => {
        if (!App.state.drawer) return;
        if (e.key === 'Escape') { e.preventDefault(); App.closeDrawer(); return; }
        if (e.key !== 'Tab') return;
        const f = [...$('#drawer').querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1], at = document.activeElement;
        if (e.shiftKey && (at === first || at === $('#drawer'))) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
      };
      document.addEventListener('keydown', App.state.trap);
    }
  }
  static closeDrawer() {
    const had = App.state.drawer; App.state.drawer = null; $('#drawer').hidden = true; document.body.classList.remove('has-drawer'); App.markRail();
    const back = App.state.returnFocus; App.state.returnFocus = null;
    if (had && back && document.contains(back)) back.focus();
  }
  static markRail() { document.querySelectorAll('#rail [data-section]').forEach((b) => b.setAttribute('aria-pressed', String((App.state.drawer ? b.dataset.section === App.state.drawer : b.dataset.section === 'market')))); }

  static renderDrawer() {
    const id = App.state.drawer; const body = $('#drawer-body'); body.replaceChildren();
    const titles = { requests: 'Your requests', history: 'Chat history', account: 'Account', settings: 'Settings', sell: 'Sell on Open Market', about: 'About and demo tools' };
    $('#drawer-title').textContent = titles[id] || '';
    ({ requests: App.drawRequests, history: App.drawHistory, account: App.drawAccount, settings: App.drawSettings, sell: App.drawSell, about: App.drawAbout }[id] || (() => {}))(body);
  }

  static drawRequests(body) {
    if (!App.state.requests.length) { body.append(el('p', 'hint', 'Order requests you prepare appear here, one per seller. Nothing is sent until you press its send button, and the seller confirms by replying.')); return; }
    for (const r of App.state.requests) body.append(App.requestCard(r));
  }

  static drawHistory(body) {
    const all = load('openmarket.history.v1', []);
    body.append(el('p', 'hint', 'Your conversations with the assistant, saved on this device only.'));
    if (!all.length) { body.append(el('p', '', 'No conversations yet. Ask the assistant something and it will appear here.')); return; }
    const view = el('div', 'transcript'); view.hidden = true;
    for (const c of all) {
      const b = el('button', 'list-btn'); b.type = 'button';
      b.append(el('span', '', c.title), el('small', '', new Date(c.started).toLocaleString() + ' · ' + c.messages.length + ' messages'));
      b.addEventListener('click', () => {
        view.replaceChildren(el('h3', '', c.title));
        for (const m of c.messages) view.append(el('div', 'msg ' + m.r, (m.r === 'u' ? 'You: ' : 'Assistant: ') + m.t));
        view.hidden = false; view.scrollIntoView({ block: 'nearest' });
      });
      body.append(b);
    }
    body.append(view);
    const clear = el('button', 'quiet', 'Clear all history'); clear.type = 'button';
    clear.addEventListener('click', () => { save('openmarket.history.v1', []); App.renderDrawer(); });
    body.append(clear);
  }

  static drawAccount(body) {
    const store = App.profiles(); const me = App.activeProfile();
    body.append(el('p', 'hint', 'Profiles live on this device only. There are no passwords because nothing is sent to a server. They save you picking your buyer type each visit.'));
    if (me) {
      const s = el('section'); s.append(el('h3', '', 'Signed in as ' + me.name), el('p', '', 'You usually buy as: ' + BUYER_LABEL[me.buyer].toLowerCase() + '.'));
      const out = el('button', 'quiet', 'Log out'); out.type = 'button';
      out.addEventListener('click', () => { store.active = null; save('openmarket.profiles.v1', store); App.renderDrawer(); });
      s.append(out); body.append(s);
    }
    const others = store.list.filter((p) => !me || p.id !== me.id);
    if (others.length) {
      const s = el('section'); s.append(el('h3', '', me ? 'Switch profile' : 'Log in'));
      for (const p of others) {
        const b = el('button', 'list-btn'); b.type = 'button'; b.append(el('span', '', p.name), el('small', '', BUYER_LABEL[p.buyer]));
        b.addEventListener('click', () => { store.active = p.id; save('openmarket.profiles.v1', store); App.page.setBuyer(p.buyer); App.renderDrawer(); });
        s.append(b);
      }
      body.append(s);
    }
    const f = el('form'); const s = el('details', 'signup'); s.open = !me; s.append(el('summary', '', me ? 'Add another profile' : 'Sign up'));
    f.innerHTML = '<label>Your name<input id="su-name" required maxlength="40" autocomplete="off"></label><label>I usually buy as<select id="su-buyer">' + Object.entries(BUYER_LABEL).map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('') + '</select></label><div class="row"><button>Create profile</button></div>';
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const p = { id: 'p' + Date.now(), name: cleanText(f.querySelector('#su-name').value, 40), buyer: f.querySelector('#su-buyer').value };
      if (!p.name) return;
      store.list.push(p); store.active = p.id; save('openmarket.profiles.v1', store); App.page.setBuyer(p.buyer); App.renderDrawer();
    });
    s.append(f); body.append(s);
  }

  static drawSettings(body) {
    const prefs = loadPrefs(); const s = el('section');
    s.innerHTML = '<h3>Money</h3><label>Show prices in <select id="s-cur">' + CURRENCIES.map((c) => '<option>' + c + '</option>').join('') + '</select></label><p class="hint" id="rate-hint" role="status">Exchange rates are looked up for you and refreshed daily.</p><h3>Order requests</h3><label>Send requests by <select id="s-chan">' + Object.entries(CHANNELS).map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('') + '</select></label><p class="hint">Nothing is sent from here. The app prepares the message and you send it.</p><div class="row"><button id="s-save" type="button">Save settings</button></div><p class="hint" id="s-note" role="status"></p>';
    body.append(s);
    const q = (id) => s.querySelector(id);
    q('#s-cur').value = prefs.currency; q('#s-chan').value = prefs.channel;
    const note = (r) => { q('#rate-hint').textContent = r ? 'Exchange rates from ' + r.source + ', updated ' + (r.updated ? r.updated.slice(0, 16) : 'today') + '. Prices in other currencies are converted for you.' : 'Could not get today\'s exchange rates, so prices stay in the seller\'s currency for now.'; };
    note(loadRates()); ensureRates().then(note);
    q('#s-save').addEventListener('click', async () => {
      const c = q('#s-cur').value; savePrefs({ currency: c, channel: q('#s-chan').value });
      q('#s-note').textContent = 'Saved.';
      if (c !== 'USD') { q('#s-note').textContent = 'Saved. Getting today\'s exchange rate...'; const r = await ensureRates(); note(r); q('#s-note').textContent = r && r.rates[c] ? 'Saved. Prices will show in ' + c + '. Compare again to update.' : 'Saved, but the exchange rate could not be fetched, so prices stay in the seller\'s currency.'; }
    });
    const tech = el('label', 'tick'); const tcb = el('input'); tcb.type = 'checkbox'; tcb.id = 's-tech'; tcb.checked = document.body.classList.contains('tech-view');
    tcb.addEventListener('change', () => App.setTech(tcb.checked)); tech.append(tcb, ' Show agent activity (model status, developer trace and the agents panel)');
    s.append(el('h3', '', 'Agent activity'), tech, el('p', 'hint', 'Shows which other agents the assistant can call, which model answered and the step-by-step trace. Turn it off for a simpler chat.'));
    const ai = el('section'); ai.append(el('h3', '', 'AI assistant'), el('p', 'hint', 'The chat uses your own AI key, which stays in this browser. Add or change it in the chat\'s AI model settings.'));
    const open = el('button', 'quiet', 'Open AI model settings'); open.type = 'button';
    open.addEventListener('click', () => { App.closeDrawer(); const d = document.querySelector('#agent-app details.ns-settings'); if (d) d.open = true; document.querySelector('#assistant').scrollIntoView({ behavior: 'smooth' }); });
    ai.append(open); body.append(ai);
  }

  // Stalls made before owner keys existed can be claimed once, from the device that should own them.
  static claimBox(body) {
    const box = el('section', 'claim'); box.hidden = true; body.append(box);
    fetch('/api/claimable', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      const mine = new Set(App.myStalls().map((x) => x.id)); const list = (j.stalls || []).filter((x) => !mine.has(x.id)); if (!list.length) return;
      box.hidden = false; box.append(el('h3', '', 'Claim a stall you made earlier'), el('p', 'hint', 'These stalls were made before owner keys existed. If one is yours, claim it once on this device to manage it. After that, nobody else can.'));
      for (const st of list) { const b = el('button', 'list-btn'); b.type = 'button'; b.append(el('span', '', st.name), el('small', '', 'Claim and manage')); b.addEventListener('click', async () => { const r = await fetch('/api/stalls/' + encodeURIComponent(st.id) + '/claim', { method: 'POST' }).then((x) => x.json()).catch(() => null); if (r && r.ok) { App.rememberStall({ id: r.id, name: r.name, url: r.url, key: r.owner_key }); App.state.managing = r.id; App.renderDrawer(); } else { b.querySelector('small').textContent = 'Could not claim this one'; } }); box.append(b); }
    }).catch(() => {});
  }

  static drawSellForm(body) {
    body.append(el('p', '', 'Put your farm, fishery, supply shop, wholesale business or shop on Open Market as its own agent website. Fill this in and press the button. Your stall is created on the spot and appears in the market.'));
    const f = el('form', 'sellform'); f.id = 'sell-form';
    f.innerHTML = '<label>Business name <input id="sf-name" required maxlength="60" placeholder="Hill Farm"></label>'
      + '<label>What kind of seller are you? <select id="sf-kind">' + Object.entries(ROLES).filter(([k]) => k !== 'other').map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('') + '</select></label>'
      + '<p class="hint" id="sf-who"></p>'
      + '<label>What you sell, in a few words <input id="sf-desc" maxlength="120" placeholder="Eggs, milk and cheese from our own animals"></label>'
      + '<label>Stall or farm address <input id="sf-loc" required minlength="8" autocomplete="street-address" placeholder="12 Market Road, Ikeja, Lagos, Nigeria"></label><p class="hint">Required. Buyers see it on your stall, and use it to check you are real before they pay.</p>'
      + '<label>Opening hours <input id="sf-hours" placeholder="Mon to Sat, 7am to 5pm"></label>'
      + '<label>Delivery or pickup <input id="sf-del" placeholder="Pickup at the farm. Delivery within 30 km."></label>'
      + '<label>How you are paid <input id="sf-pay" placeholder="Cash or bank transfer on delivery"></label>'
      + '<label id="sf-min-row">Smallest order you accept, in units (a unit is a bag, crate, kg and so on) <input id="sf-min" type="number" min="0" step="any" placeholder="10"></label><p class="hint" id="sf-min-hint"></p>'
      + '<label>Prices are in <select id="sf-cur">' + CURRENCIES.map((c) => '<option>' + c + '</option>').join('') + '</select></label>'
      + '<label>WhatsApp number for orders <input id="sf-wa" inputmode="tel" placeholder="+1 555 0100"></label>'
      + '<label>Email for orders <input id="sf-mail" type="email" placeholder="orders@example.com"></label>'
      + '<label>Your price list, one item per line <textarea id="sf-prices" rows="7" placeholder="Eggs 4.20 per dozen&#10;Whole milk 1.80 per litre&#10;Cheddar 9.50 per kg"></textarea></label>'
      + '<div id="sf-preview" class="sf-preview" aria-live="polite"></div>'
      + '<p class="msg err" id="sf-err" role="alert" hidden></p>'
      + '<div class="row"><button type="submit" id="sf-go">Create my stall</button></div>';
    body.append(f);
    const notice = el('p', 'msg err'); notice.id = 'sf-down'; notice.hidden = true; f.prepend(notice);
    fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((j) => { if (!(j && j.stall_maker)) throw new Error('no'); }).catch(() => {
      notice.hidden = false; notice.textContent = 'Creating stalls is switched off on this copy of Open Market. You can still fill in the form and save your details; the site owner can then create the stall.';
    });
    const kindHint = { farm: 'Farms sell to wholesalers.', fishery: 'Fisheries sell to wholesalers.', wholesaler: 'Wholesalers sell in bulk only. Add the minimum order for each item when you set up stock.', retailer: 'Retailers sell to households and buy from wholesalers.', input_supplier: 'Farm suppliers sell feed, seed and fertilizer to farms.' };
    const hint = () => {
      const k = $('#sf-kind').value; $('#sf-who').textContent = kindHint[k] || '';
      $('#sf-min-row').hidden = $('#sf-min-hint').hidden = k === 'retailer';
      $('#sf-min-hint').textContent = k === 'wholesaler' ? 'Required. Wholesalers sell in bulk only, so households can buy from you only when they reach this minimum.' : 'Optional. Leave it empty to sell any amount.';
    };
    const preview = () => {
      const items = parsePriceList($('#sf-prices').value); const box = $('#sf-preview'); box.replaceChildren();
      if (!$('#sf-prices').value.trim()) return;
      box.append(el('strong', '', items.length ? items.length + (items.length === 1 ? ' item understood' : ' items understood') : 'No prices understood yet. Write each line like: Tomatoes 2.40 per kg'));
      const ul = el('ul', 'plain small'); for (const it of items.slice(0, 12)) ul.append(el('li', '', it.name + ': ' + it.price + (it.unit ? ' per ' + it.unit : ''))); box.append(ul);
    };
    $('#sf-kind').addEventListener('change', hint); $('#sf-prices').addEventListener('input', preview); hint();
    const fail = (t) => { const err = $('#sf-err'); err.textContent = t; err.hidden = false; };
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); $('#sf-err').hidden = true;
      const v = (id) => $('#' + id).value.replace(/[\r\n]+/g, ' ').trim();
      const body = { name: v('sf-name'), kind: v('sf-kind'), description: v('sf-desc'), location: v('sf-loc'), hours: v('sf-hours'), delivery: v('sf-del'), payment: v('sf-pay'), currency: v('sf-cur'), whatsapp: v('sf-wa'), email: v('sf-mail'), min_order: v('sf-min'), prices: $('#sf-prices').value };
      if (!body.name) return fail('Enter your business name.');
      if (body.location.length < 8) return fail('Enter your stall or farm address (street, city and country) so buyers know where you are.');
      if (!parsePriceList(body.prices).length) return fail('Add at least one price, one per line, like: Tomatoes 2.40 per kg');
      if (!body.whatsapp && !body.email) return fail('Add a WhatsApp number or an email so buyers can reach you. Orders are sent there.');
      if (body.kind === 'wholesaler' && !(Number(body.min_order) >= 2)) return fail('Wholesalers sell in bulk only. Enter the smallest order you accept, at least 2 units.');
      const go = $('#sf-go'); go.disabled = true; go.textContent = 'Creating your stall...';
      let res = null;
      try { res = await fetch('/api/stalls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, market_url: location.origin }) }); } catch { res = null; }
      go.disabled = false; go.textContent = 'Create my stall';
      let out = null; try { out = res && await res.json(); } catch { out = null; }
      const box = $('#sf-preview'); box.replaceChildren();
      if (out && out.ok) {
        const done = el('div', 'sf-done'); done.append(el('h3', '', 'Your stall is live'), el('p', '', out.name + ' has ' + out.items + ' items. Buyers can now find it in the market. Next, open Manage to add a photo of each product: buyers trust a seller more when they can see what they are buying.'));
        App.rememberStall({ id: out.id, name: out.name, url: out.url, key: out.owner_key });
        const open = el('a', 'btnlink', 'Open my stall'); open.href = out.url; open.target = '_blank'; open.rel = 'noopener noreferrer';
        const refresh = el('button', 'quiet', 'Refresh the market'); refresh.type = 'button'; refresh.addEventListener('click', () => location.reload());
        const manage = el('button', 'quiet', 'Manage my stall'); manage.type = 'button'; manage.addEventListener('click', () => { App.state.managing = out.id; App.state.adding = false; App.renderDrawer(); });
        done.append(el('div', 'row'), el('p', 'hint', 'To change stock or prices later, open Sell here and choose Manage. Stock you do not re-confirm is marked as old, so buyers are never misled.'), el('p', 'hint', 'Your owner key (keep it safe, it lets you manage this stall from another device): ' + out.owner_key));
        done.children[2].append(open, manage, refresh); box.append(done); return;
      }
      if (out && out.reason) return fail(out.reason);
      // No stall-maker behind this copy of the page (for example a plain static host): hand back the file instead.
      const text = Object.entries({ name: body.name, kind: body.kind, currency: body.currency, description: body.description, location: body.location, hours: body.hours, delivery: body.delivery, payment: body.payment, whatsapp: body.whatsapp, email: body.email }).filter(([, x]) => x).map(([k, x]) => k + ': ' + x).join('\n') + '\n\n' + body.prices.trim() + '\n';
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = slugify(body.name) + '-stall.txt'; document.body.append(a); a.click(); a.remove();
      fail('Creating stalls is switched off on this copy of Open Market' + (res ? ' (the server answered ' + res.status + ')' : ' (no answer from the server)') + ', so your stall details were saved as a file for the site owner. Site owner: start the app with the Start Open Market file, or run node tools/serve-all.mjs from the newest folder, after closing any older copy.');
    });
  }


  // ---- stalls made on this device ----
  static myStalls() { return load('openmarket.mystalls.v1', []); }
  static rememberStall(st) { const all = App.myStalls().filter((x) => x.id !== st.id); all.push(st); save('openmarket.mystalls.v1', all); }
  static async api(path, key, method = 'GET', body) {
    const r = await fetch(path, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Owner-Key': key }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, ...(j || { ok: false, reason: 'The server did not answer.' }) };
  }

  static drawSell(body) {
    const mine = App.myStalls();
    if (App.state.deleted) { const n = el('p', 'hint'); n.setAttribute('role', 'status'); n.textContent = 'Deleted "' + App.state.deleted + '".'; body.append(n); App.state.deleted = null; }
    if (App.state.managing && mine.some((x) => x.id === App.state.managing)) return App.drawManage(body, mine.find((x) => x.id === App.state.managing));
    if (!mine.length && !App.state.adding) { App.claimBox(body); }
    if (!mine.length || App.state.adding) {
      if (mine.length) { const back = el('button', 'quiet', 'Back to my stalls'); back.type = 'button'; back.addEventListener('click', () => { App.state.adding = false; App.renderDrawer(); }); body.append(back); }
      return App.drawSellForm(body);
    }
    body.append(el('p', '', 'Your stalls on this device. Keep stock and prices up to date so buyers and agents can rely on them.'));
    for (const st of mine) {
      const card = el('div', 'mystall'); card.append(el('strong', '', st.name));
      const row = el('div', 'row');
      const manage = el('button', '', 'Manage stock and prices'); manage.type = 'button'; manage.addEventListener('click', () => { App.state.managing = st.id; App.renderDrawer(); });
      const open = el('a', 'quiet btnlink2', 'Open page'); open.href = st.url; open.target = '_blank'; open.rel = 'noopener noreferrer';
      row.append(manage, open); card.append(row); body.append(card);
    }
    const add = el('button', 'quiet', 'Add another stall'); add.type = 'button'; add.addEventListener('click', () => { App.state.adding = true; App.renderDrawer(); });
    body.append(add);
    App.claimBox(body);
    const rec = el('details', 'recover'); rec.append(el('summary', '', 'Manage a stall from another device'));
    const rf = el('form'); rf.innerHTML = '<label>Stall name as shown in the address, for example hill-farm <input id="rc-id" required></label><label>Owner key <input id="rc-key" required autocomplete="off"></label><div class="row"><button>Add to my stalls</button></div><p class="msg err" id="rc-err" role="alert" hidden></p>';
    rf.addEventListener('submit', async (e) => { e.preventDefault(); const id = rf.querySelector('#rc-id').value.trim().toLowerCase(); const key = rf.querySelector('#rc-key').value.trim(); const r = await App.api('/api/stalls/' + encodeURIComponent(id), key); if (r.ok) { App.rememberStall({ id, name: r.name, url: r.url, key }); App.renderDrawer(); } else { const er = rf.querySelector('#rc-err'); er.textContent = 'That stall name and key do not match.'; er.hidden = false; } });
    rec.append(rf); body.append(rec);
  }

  static async drawManage(body, st) {
    const back = el('button', 'quiet', 'Back to my stalls'); back.type = 'button'; back.addEventListener('click', () => { App.state.managing = null; App.renderDrawer(); }); body.append(back);
    const status = el('p', 'hint', 'Loading your stall...'); body.append(status);
    const r = await App.api('/api/stalls/' + encodeURIComponent(st.id), st.key);
    if (!r.ok) { status.className = 'msg err'; status.textContent = 'You do not have this stall\'s owner key on this device, so it cannot be managed here. Use "Manage a stall from another device" with the owner key shown when it was created.'; return; }
    status.remove();
    body.append(el('h3', '', r.name));
    const f = el('form', 'sellform manage');
    const det = r.details;
    f.innerHTML = '<p class="hint">Confirm what you have today. Buyers and their agents only treat an item as available when its stock was confirmed recently.</p>'
      + '<div id="mg-items"></div>'
      + '<label class="tick"><input type="checkbox" id="mg-confirm" checked> Everything above is correct as of today</label>'
      + '<details id="mg-wanted-box" open><summary>Buyers are asking for</summary><div id="mg-wanted" aria-live="polite"><p class="hint">Loading...</p></div></details>'
      + '<details><summary>Add more items</summary><label>One per line <textarea id="mg-add" rows="4" placeholder="Cheddar 9.50 per kg"></textarea></label>' + (r.role === 'retailer' ? '' : '<label>Smallest order for these <input id="mg-addmin" type="number" min="0" step="any"></label>') + '</details>'
      + '<details><summary>Business details</summary><label>What you sell <input id="mg-desc"></label><label>Stall or farm address <input id="mg-loc"></label><label>Opening hours <input id="mg-hours"></label><label>Delivery or pickup <input id="mg-del"></label><label>How you are paid <input id="mg-pay"></label><label>WhatsApp number <input id="mg-wa"></label><label>Email <input id="mg-mail" type="email"></label></details>'
      + '<p class="msg err" id="mg-err" role="alert" hidden></p><p class="hint" id="mg-ok" role="status"></p><div class="row"><button type="submit" id="mg-save">Save changes</button></div>';
    body.append(f); App.drawDelete(body, st, r.name);
    const q = (id) => f.querySelector(id);
    q('#mg-desc').value = det.description || ''; q('#mg-loc').value = det.location || ''; q('#mg-hours').value = det.hours || ''; q('#mg-del').value = det.delivery || ''; q('#mg-pay').value = det.payment || ''; q('#mg-wa').value = det.whatsapp || ''; q('#mg-mail').value = det.email || '';
    App.fillWanted(q, r.role);
    const box = q('#mg-items'); const rows = [];
    for (const it of r.items) {
      const c = el('fieldset', 'mgitem'); c.dataset.id = it.id;
      c.innerHTML = '<legend></legend><label>Price <input class="m-price" type="number" min="0" step="any"></label><label>Unit <input class="m-unit"></label><label>Quantity in stock <input class="m-qty" type="number" min="0" step="any"></label><label>Smallest order <input class="m-min" type="number" min="0" step="any"></label><label class="tick"><input type="checkbox" class="m-in"> Available</label><label class="tick"><input type="checkbox" class="m-rm"> Remove this item</label><div class="photos"><span class="ph-title">Photos (up to ' + (r.photo_limits ? r.photo_limits.per_item : 2) + '). Buyers see these next to your price.</span><div class="ph-row"></div><label class="ph-add">Add a photo <input type="file" accept="image/*" class="ph-file" multiple></label><p class="hint ph-msg" role="status"></p></div>';
      c.querySelector('legend').textContent = it.name; App.wirePhotos(c, st, it, r.photo_limits);
      c.querySelector('.m-price').value = it.price; c.querySelector('.m-unit').value = it.unit; c.querySelector('.m-qty').value = it.qty; c.querySelector('.m-min').value = it.min_order; c.querySelector('.m-in').checked = it.in_stock;
      box.append(c); rows.push([it, c]);
    }
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); q('#mg-err').hidden = true; q('#mg-ok').textContent = '';
      const items = rows.map(([it, c]) => ({ id: it.id, name: it.name, price: c.querySelector('.m-price').value, unit: c.querySelector('.m-unit').value, qty: c.querySelector('.m-qty').value, min_order: c.querySelector('.m-min').value, in_stock: c.querySelector('.m-in').checked, remove: c.querySelector('.m-rm').checked }));
      const go = q('#mg-save'); go.disabled = true; go.textContent = 'Saving...';
      const res = await App.api('/api/stalls/' + encodeURIComponent(st.id), st.key, 'PUT', { items, confirm_all: q('#mg-confirm').checked, add_prices: q('#mg-add').value, add_min_order: q('#mg-addmin') ? q('#mg-addmin').value : '', details: { description: q('#mg-desc').value, location: q('#mg-loc').value, hours: q('#mg-hours').value, delivery: q('#mg-del').value, payment: q('#mg-pay').value, whatsapp: q('#mg-wa').value, email: q('#mg-mail').value } });
      go.disabled = false; go.textContent = 'Save changes';
      if (res.ok) { q('#mg-ok').textContent = 'Saved. Buyers and agents now see ' + res.items + ' items with today\'s confirmation.'; App.page.core.listSellers().catch(() => {}); }
      else { q('#mg-err').textContent = res.reason; q('#mg-err').hidden = false; }
    });
  }

  /** The photo controls of one item in Manage. Photos are saved at once, separately from "Save changes". */
  static wirePhotos(c, st, it, limits) {
    const per = (limits && limits.per_item) || 2; const row = c.querySelector('.ph-row'), msg = c.querySelector('.ph-msg'), file = c.querySelector('.ph-file');
    const draw = () => {
      row.replaceChildren();
      (it.photos || []).forEach((u, n) => {
        const box = el('span', 'ph'); const rm = el('button', 'quiet', 'Remove'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove photo ' + (n + 1) + ' of ' + it.name);
        rm.addEventListener('click', () => save({ keep: (it.photos || []).map((_, i) => i).filter((i) => i !== n), add: [] }, 'Removed.'));
        box.append(thumb(u + '?v=' + Date.now(), it.name + ', photo ' + (n + 1)), rm); row.append(box);
      });
      file.disabled = (it.photos || []).length >= per; c.querySelector('.ph-add').classList.toggle('off', file.disabled);
    };
    const save = async (body, done) => {
      msg.textContent = 'Saving...';
      const res = await App.api('/api/stalls/' + encodeURIComponent(st.id) + '/photos/' + encodeURIComponent(it.id), st.key, 'PUT', body);
      if (res.ok) { it.photos = res.photos; msg.textContent = done; draw(); } else msg.textContent = res.reason || 'Could not save the photo.';
    };
    file.addEventListener('change', async () => {
      const room = per - (it.photos || []).length; const chosen = [...file.files].slice(0, room); file.value = ''; if (!chosen.length) return;
      msg.textContent = 'Preparing the photo...';
      try { const add = []; for (const f of chosen) add.push(await shrinkPhoto(f)); await save({ keep: (it.photos || []).map((_, i) => i), add }, 'Photo added. Buyers see it now.'); }
      catch (e) { msg.textContent = e.message; }
    });
    draw();
  }

  /** The Wanted board inside Manage: unmet requests from buyers this seller could serve. */
  static async fillWanted(q, role) {
    const box = q('#mg-wanted'); if (!box) return;
    let items = []; try { const r = await fetch('/api/wanted', { cache: 'no-store' }); if (r.ok) items = (await r.json()).items || []; } catch { /* offline */ }
    const mine = items.filter((i) => (BUYER_ROLES[i.buyer] || []).includes(role)).slice(0, 12);
    box.replaceChildren();
    if (!mine.length) { box.append(el('p', 'hint', 'Nothing yet. When a buyer asks for something no seller lists, it shows here, without any personal details.')); return; }
    box.append(el('p', 'hint', 'Items buyers wanted that no seller listed. Tap one, then type your price after the name.'));
    const ul = el('ul', 'wanted');
    for (const i of mine) {
      const li = el('li'); const t = i.query + ' · asked ' + i.count + (i.count === 1 ? ' time' : ' times') + (i.qty ? ', typically ' + i.qty + (i.unit ? ' ' + i.unit : '') : '');
      const b = el('button', 'quiet', 'Add ' + i.query); b.type = 'button';
      b.addEventListener('click', () => { const ta = q('#mg-add'); ta.closest('details').open = true; const name = i.query.replace(/(^| )\S/g, (m) => m.toUpperCase()); ta.value = (ta.value ? ta.value.replace(/\s*$/, '\n') : '') + name + ' '; ta.focus(); });
      li.append(el('span', '', t), ' ', b); ul.append(li);
    }
    box.append(ul);
  }

  static drawDelete(body, st, name) {
    const d = el('details', 'danger'); d.append(el('summary', '', 'Delete this stall'));
    const f = el('form');
    f.innerHTML = '<p class="hint">This removes the stall page, its price list and its listing in the market for good. It cannot be undone. Type the stall name to confirm.</p><label>Stall name <input id="dl-name" autocomplete="off" required></label><p class="msg err" id="dl-err" role="alert" hidden></p><div class="row"><button type="submit" id="dl-go" class="danger-btn" disabled>Delete stall</button></div>';
    const input = f.querySelector('#dl-name'), go = f.querySelector('#dl-go');
    const same = () => input.value.trim().toLowerCase() === String(name).trim().toLowerCase();
    input.addEventListener('input', () => { go.disabled = !same(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (!same()) return;
      go.disabled = true; go.textContent = 'Deleting...';
      const res = await App.api('/api/stalls/' + encodeURIComponent(st.id), st.key, 'DELETE');
      if (res.ok) {
        save('openmarket.mystalls.v1', App.myStalls().filter((x) => x.id !== st.id));
        const ix = App.page.sellers.findIndex((x) => x.id === st.id); if (ix >= 0) App.page.sellers.splice(ix, 1);
        App.state.managing = null; App.state.deleted = name; App.renderDrawer(); App.renderChain();
      } else { const er = f.querySelector('#dl-err'); er.textContent = res.reason || 'The stall could not be deleted.'; er.hidden = false; go.textContent = 'Delete stall'; go.disabled = !same(); }
    });
    d.append(f); body.append(d);
  }

  static drawAbout(body) {
    const a = el('section'); a.innerHTML = '<h3>How it stays honest</h3><p class="hint">Every price comes from the seller\'s own public price list, read when you ask. An item only counts as available if its seller confirmed the stock recently; otherwise it is flagged. Wholesalers sell in bulk only, and the chain is kept: farms sell to wholesalers, wholesalers to shops and kitchens, retailers to households. Open Market never takes payment: the seller confirms your request by replying.</p>';
    body.append(a);
    const d = el('section'); d.innerHTML = '<h3>For other agent websites</h3><p class="hint">Everything is public. Each seller site can be called by any agent website and shares its live price list.</p><ul class="plain small"><li><a href="agent-manifest.json">agent-manifest.json</a></li><li><a href="api/directory">api/directory</a> (every seller, its agent files and its trust facts)</li><li><a href="open_market.network.json">open_market.network.json</a></li><li><a href="sellers.json">sellers.json</a></li><li><a href="links.json">links.json</a></li></ul>';
    body.append(d);
    const ver = el('p', 'hint small'); ver.id = 'about-version'; ver.textContent = 'Checking the server...'; body.append(ver);
    fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((j) => { ver.textContent = 'Open Market ' + j.version + '. Stall maker: on.'; }).catch(() => { ver.textContent = 'Stall maker: off on this copy.'; });
    const showDemo = new URLSearchParams(location.search).has('demo');
    const demo = el('section'); demo.hidden = !showDemo; demo.innerHTML = '<h3>Demo tools</h3><p class="hint">The sellers are samples with a simulated clock, so you can watch stale data get caught in the comparison.</p><p id="clock" class="clock"></p><div class="stack"><button class="quiet" id="demo-advance" type="button">Move 3 days ahead</button><button class="quiet" id="demo-soldout" type="button">Green Valley sells out of tomatoes</button><button class="quiet" id="demo-reset" type="button">Reset demo</button></div><p class="hint" id="demo-note" role="status"></p>';
    if (showDemo) body.append(demo);
    const d0 = new Date(BASE + App.page.clock.offset);
    demo.querySelector('#clock').textContent = 'Demo day: ' + d0.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const note = (t) => { App.renderDrawer(); const n = $('#demo-note'); if (n) n.textContent = t; };
    demo.querySelector('#demo-advance').addEventListener('click', () => { App.page.advanceDays(3); note('Moved 3 days ahead. Stock and prices that sellers have not re-confirmed now count as old. Compare again.'); });
    demo.querySelector('#demo-soldout').addEventListener('click', () => { App.page.soldOut('green-valley-farm', 'vine-tomatoes'); note('Green Valley Farm just marked its vine tomatoes as sold out. Compare again.'); });
    demo.querySelector('#demo-reset').addEventListener('click', () => { App.page.reset(); note('Demo reset.'); });
  }

  static async start() {
    const sellers = await (await fetch('sellers.json', { cache: 'no-store' })).json();
    const fetchJson = async (url) => { const r = await fetch(url, { cache: 'no-store', credentials: 'omit' }); if (!r.ok) throw new Error(url + ' answered ' + r.status); return r.json(); };
    App.page = new MarketPage({ sellers, fetchJson, ui: {
      seller: App.updateSeller, comparison: App.renderComparison, request: App.addRequest,
      buyer: (b) => { const r = document.querySelector('input[name=buyer][value=' + b + ']'); if (r) r.checked = true; App.renderBuyer(b); },
    } });
    let tv = null; try { tv = localStorage.getItem('openmarket.tech'); } catch { /* ignore */ }
    App.setTech(tv !== '0' || new URLSearchParams(location.search).has('dev'));
    ensureRates().then(() => { /* later comparisons use the fresh rates */ });
    App.buildRail(); App.renderChain();
    const me = App.activeProfile(); if (me) App.page.setBuyer(me.buyer); else App.renderBuyer('home');
    document.querySelectorAll('input[name=buyer]').forEach((r) => r.addEventListener('change', () => App.page.setBuyer(r.value)));
    $('#list-form').addEventListener('submit', (e) => { e.preventDefault(); App.submitList($('#want-input').value, App.page.buyer); });
    // Read every seller once, so each card says how fresh its stock is.
    App.page.core.listSellers().then(() => App.markUnreachable()).catch(() => App.markUnreachable());
    App.watchChat();
    const mg = new URLSearchParams(location.search).get('manage'); if (mg) { App.state.managing = mg; App.openDrawer('sell'); }
  }
}

if (typeof window !== 'undefined') await App.start();
