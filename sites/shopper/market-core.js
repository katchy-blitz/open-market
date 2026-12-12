// The shopper's comparison logic. It is plain code with no page in it, so the page, the assistant's actions
// and the tests all call the same thing. Everything it knows about a seller comes from that seller's public
// inventory.json, read fresh each time.
import { evaluateItem, matchItems, nowFor, cleanText, validateInventory, unitPriceFor, ageText, toItemQty } from './freshness.js';
import { formatMoney } from './prefs.js';

// The distribution chain. Producers sell to wholesalers, wholesalers sell in bulk to shops and kitchens, retailers sell to
// households, and farms buy their inputs from suppliers. A household may also buy from a wholesaler, but only by meeting
// its bulk minimum: each wholesale item's min_order enforces that, so the chain is kept without a special case.
export const BUYER_ROLES = {
  home: ['retailer', 'wholesaler'],
  shop: ['wholesaler'],
  wholesaler: ['farm', 'fishery'],
  farm: ['input_supplier'],
  any: null,
};
export const BUYER_LABEL = { home: 'Buying food for home', shop: 'Stocking a shop or kitchen', wholesaler: 'Buying to resell in bulk', farm: 'Buying for my farm' };
// How a stall made with Sell here is described. Sample stalls have no trust facts. Open Market does not score sellers: these are facts and a plain label.
export const TRUST_TEXT = { verified: 'Checked by Open Market', active: 'Active seller', new: 'New seller, not checked', quiet: 'Not updated lately', reported: 'Reported by buyers' };
export const ROLE_PLURAL = { farm: 'farms', fishery: 'fisheries', input_supplier: 'farm suppliers', wholesaler: 'wholesalers', retailer: 'retailers' };

// Why an item is below the minimum, in words a buyer understands. Wholesalers sell in bulk only.
export function minimumText(role, item) {
  const base = 'Minimum order is ' + item.min_order + ' ' + (item.unit || 'units') + (item.pack_size ? ' (' + item.min_order * item.pack_size.amount + ' ' + item.pack_size.unit + ')' : '') + '.';
  return role === 'wholesaler' ? 'Wholesale, bulk only. ' + base : base;
}

const RANK = { available_current: 0, available_stale: 1, unconfirmed: 2 };
const rankOf = (ev) => (ev.availability === 'available' ? (ev.price_status === 'current' ? RANK.available_current : RANK.available_stale) : ev.availability === 'unconfirmed' ? RANK.unconfirmed : 9);

export { toItemQty };

export function handoff(channel, contact, subject, message) {
  const c = contact || {};
  if (channel === 'email') return { link: 'mailto:' + encodeURIComponent(c.email || '') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(message), label: 'Email' };
  if (channel === 'sms') return { link: 'sms:' + String(c.sms || c.whatsapp || '').replace(/[^\d+]/g, '') + '?&body=' + encodeURIComponent(message), label: 'Text message' };
  const digits = String(c.whatsapp || '').replace(/\D/g, '');
  return { link: (digits ? 'https://wa.me/' + digits : 'https://wa.me/') + '?text=' + encodeURIComponent(message), label: 'WhatsApp' };
}

/**
 * Create the market.
 * :param sellers: [{id, name, role, base, sample}] the sellers this market knows about (name and kind only).
 * :param fetchJson: async (url) => parsed JSON. The page passes fetch; tests pass a fake web.
 * :param clock: {offset} the demo clock; overrides: {sellerId: {itemId: 'sold_out'}}.
 */
export function createMarket({ sellers, fetchJson, clock = { offset: 0 }, overrides = {}, getPrefs, getBuyer, onSeller }) {
  const prefs = () => (getPrefs ? getPrefs() : { currency: 'USD', rate: 1, channel: 'whatsapp' });
  const money = (amount, cur) => formatMoney(amount, cur || 'USD', prefs());
  const byId = Object.fromEntries(sellers.map((s) => [s.id, s]));

  async function readSeller(entry) {
    const inv = await fetchJson(new URL('inventory.json', entry.base).href);
    const problems = validateInventory(inv);
    if (problems.length) throw new Error(entry.name + ' has a broken price list: ' + problems[0]);
    const now = nowFor(inv, clock.offset);
    const ov = overrides[entry.id] || {};
    for (const it of inv.items) if (ov[it.id] === 'sold_out') { it.in_stock = false; it.qty = 0; it.stock_checked_at = new Date(now).toISOString(); }
    const s = inv.seller || {};
    const out = { id: entry.id, base: entry.base, trust: entry.trust || null, name: cleanText(s.name || entry.name, 60), role: s.role || entry.role, inv, now, currency: inv.currency || 'USD', sample: !!inv.sample, contact: s.contact || {}, profile: s.profile || {} };
    if (onSeller) onSeller({ id: out.id, name: out.name, role: out.role, sample: out.sample, items: inv.items.length, unconfirmed: inv.items.filter((it) => evaluateItem(it, inv, now).availability === 'unconfirmed').length, checkin: ageText(now - Date.parse(inv.last_checkin_at || '')) });
    return out;
  }

  async function allSellers(buyer) {
    const roles = BUYER_ROLES[buyer || 'any'] || null;
    const out = [];
    for (const entry of sellers) {
      // The directory already says what kind of seller this is, so sellers this buyer would not be shown are never contacted.
      if (roles && !roles.includes(entry.role)) { out.push({ filtered: true, name: entry.name, id: entry.id }); continue; }
      try { out.push(await readSeller(entry)); } catch (e) { out.push({ id: entry.id, name: entry.name, error: e.message }); }
    }
    return out;
  }

  const photosOf = (it, base) => (Array.isArray(it.images) ? it.images : []).slice(0, 2).map((x) => { try { return new URL(x, base).href; } catch { return ''; } }).filter(Boolean);
  const lineView = (it, ev, qty, cur, extraNote, base) => {
    const up = unitPriceFor(it, qty); const ph = photosOf(it, base);
    return { ...(ph.length ? { image: ph[0], images: ph } : {}), item_id: it.id, item: cleanText(it.name, 60), qty, unit: cleanText(it.unit || '', 15), unit_price: up, unit_price_text: money(up, cur) + (it.unit ? ' per ' + cleanText(it.unit, 15) : ''), line_total: up * qty, line_total_text: money(up * qty, cur), price_break_applied: up < it.price, availability: ev.availability, price_status: ev.price_status, stock_confirmed: ev.stock_age, price_confirmed: ev.price_age, harvested: ev.harvested, note: [extraNote, ev.note].filter(Boolean).join(' ') };
  };

  async function listSellers() {
    const all = await allSellers('any');
    return all.map((s) => s.error ? { seller_id: s.id, name: s.name, error: s.error } : { seller_id: s.id, name: s.name, kind: s.role, sample: s.sample, location: cleanText(s.profile.location, 80), ...(s.trust ? { trust: TRUST_TEXT[s.trust.label], trust_facts: { listed_days: s.trust.listed_days, updates: s.trust.updates, days_since_update: s.trust.days_since_update, photos: s.trust.photos, buyer_reports: s.trust.reports, checked_by_open_market: !!s.trust.verified } } : {}), stock_last_confirmed: ageText(s.now - Date.parse(s.inv.last_checkin_at || '')) });
  }

  async function compare(rawWants, buyerArg) {
    const buyer = BUYER_ROLES[buyerArg] !== undefined && buyerArg ? buyerArg : (getBuyer ? getBuyer() : 'any');
    const wants = (rawWants || []).slice(0, 12).map((w) => ({ query: cleanText(w.query, 60), qty: Math.max(0.1, Math.min(100000, Number(w.qty) || 1)), unit: cleanText(w.unit || '', 15) })).filter((w) => w.query);
    if (!wants.length) return { ok: false, reason: 'Nothing to look for. Give at least one item.' };
    const all = await allSellers(buyer);
    const active = all.filter((s) => !s.error && !s.filtered);
    const picks = []; const skipped = []; const notFound = []; const byItem = [];
    for (const w of wants) {
      const cands = [];
      for (const s of active) {
        const m = matchItems(s.inv, w.query)[0];
        if (!m) continue;
        const conv = toItemQty(w, m);
        if (conv.skip) { skipped.push({ want: w.query, seller: s.name, reason: conv.skip }); continue; }
        const ev = evaluateItem(m, s.inv, s.now, conv.qty);
        if (ev.below_minimum) { skipped.push({ want: w.query, seller: s.name, reason: minimumText(s.role, m) }); continue; }
        if (rankOf(ev) === 9) { skipped.push({ want: w.query, seller: s.name, reason: ev.note }); continue; }
        cands.push({ s, m, ev, conv, total: unitPriceFor(m, conv.qty) * conv.qty });
      }
      cands.sort((a, b) => rankOf(a.ev) - rankOf(b.ev) || a.total - b.total);
      byItem.push({ want: w.query, qty: w.qty, unit: w.unit, sellers_with_item: cands.length, options: cands.slice(0, 6).map((c, i) => ({ seller_id: c.s.id, seller: c.s.name, kind: c.s.role, sample: c.s.sample, ...(c.s.trust ? { trust_label: c.s.trust.label } : {}), item: cleanText(c.m.name, 60), best: i === 0, ...(({ image, images, qty, unit_price_text, line_total_text, line_total, availability, price_status, stock_confirmed, note }) => ({ ...(image ? { image, images } : {}), qty, unit: cleanText(c.m.unit || '', 15), unit_price_text, line_total_text, line_total, availability, price_status, stock_confirmed, note }))(lineView(c.m, c.ev, c.conv.qty, c.s.currency, c.conv.note, c.s.base)) })), not_offered: skipped.filter((x) => x.want === w.query).map((x) => ({ seller: x.seller, reason: x.reason })).slice(0, 6) });
      if (!cands.length) { notFound.push(w.query); continue; }
      const best = cands[0];
      for (const c of cands.slice(1)) if (c.total < best.total && rankOf(c.ev) > rankOf(best.ev)) skipped.push({ want: w.query, seller: c.s.name, reason: 'Cheaper (' + money(c.total, c.s.currency) + ' total) but ' + (c.ev.availability === 'unconfirmed' ? 'stock is not confirmed recently' : 'its price may have changed') + '.' });
      picks.push({ want: w.query, seller_id: best.s.id, seller: best.s.name, kind: best.s.role, sample: best.s.sample, ...(best.s.trust ? { trust_label: best.s.trust.label } : {}), currency: best.s.currency, ...lineView(best.m, best.ev, best.conv.qty, best.s.currency, best.conv.note, best.s.base) });
    }
    const orders = [];
    for (const p of picks) {
      let o = orders.find((x) => x.seller_id === p.seller_id);
      if (!o) { o = { seller_id: p.seller_id, seller: p.seller, kind: p.kind, sample: p.sample, ...(p.trust_label ? { trust_label: p.trust_label } : {}), currency: p.currency, lines: [], total: 0 }; orders.push(o); }
      o.lines.push(p); o.total += p.line_total;
    }
    for (const o of orders) o.total_text = money(o.total, o.currency);
    const cur = new Set(orders.map((o) => o.currency));
    const grand = cur.size <= 1 ? orders.reduce((n, o) => n + o.total, 0) : null;
    return {
      ok: true, buyer, orders, by_item: byItem,
      grand_total_text: !orders.length ? '' : grand === null ? 'Sellers use different currencies; see each order.' : money(grand, [...cur][0]),
      skipped: skipped.slice(0, 8), not_found: notFound,
      other_kinds_hidden: all.filter((s) => s.filtered).map((s) => s.name),
      unreachable: all.filter((s) => s.error).map((s) => ({ seller_id: s.id, error: s.error })),
      rule: 'Only items marked available are firm. Unconfirmed or price-may-have-changed items must be flagged to the shopper. Never say an order is placed or paid.',
    };
  }

  // Check an order for ONE seller against that seller's price list right now. Changes nothing.
  async function checkOrder(args) {
    const entry = byId[args.seller_id];
    if (!entry) return { ok: false, field: 'seller_id', reason: 'Unknown seller: ' + cleanText(args.seller_id, 40) };
    let s;
    const allowed = BUYER_ROLES[getBuyer ? getBuyer() : 'any'];
    if (allowed && !allowed.includes(entry.role)) return { ok: false, field: 'seller_id', reason: entry.name + ' is a ' + entry.role.replace('_', ' ') + ' and does not sell to this kind of buyer. This buyer buys from ' + allowed.map((r) => ROLE_PLURAL[r]).join(' and ') + '.' };
    try { s = await readSeller(entry); } catch (e) { return { ok: false, field: 'seller_id', reason: e.message }; }
    const lines = []; const problems = []; const flags = []; let total = 0;
    for (const l of (args.lines || []).slice(0, 20)) {
      const qty = Math.max(0.1, Math.min(100000, Number(l.qty) || 1));
      const it = s.inv.items.find((x) => x.id === l.item_id);
      if (!it) { problems.push('Item not found: ' + cleanText(l.item_id, 40)); continue; }
      const ev = evaluateItem(it, s.inv, s.now, qty);
      if (ev.below_minimum) { problems.push(it.name + ': ' + minimumText(s.role, it)); continue; }
      if (ev.availability === 'unavailable' || ev.availability === 'insufficient') { problems.push(it.name + ': ' + ev.note); continue; }
      if (ev.availability === 'unconfirmed') flags.push(it.name + ': stock last confirmed ' + ev.stock_age + '. The seller will confirm.');
      else if (ev.price_status !== 'current') flags.push(it.name + ': price last confirmed ' + ev.price_age + ' and may have changed.');
      const up = unitPriceFor(it, qty);
      lines.push({ ...(photosOf(it, s.base)[0] ? { image: photosOf(it, s.base)[0] } : {}), id: it.id, name: cleanText(it.name, 60), qty, unit: cleanText(it.unit || '', 15), price: up, line_total: up * qty, price_text: money(up, s.currency), total_text: money(up * qty, s.currency) });
      total += up * qty;
    }
    if (problems.length || !lines.length) return { ok: false, reason: problems.join(' ') || 'Nothing to order.' };
    const own = { currency: s.currency, rate: 1 }; // the message to the seller uses the seller's own currency
    const message = 'Hello ' + s.name + ', I would like to order through Open Market:\n' + lines.map((l) => '- ' + l.qty + ' ' + l.unit + ' ' + l.name + ' @ ' + formatMoney(l.price, s.currency, own) + ' = ' + formatMoney(l.line_total, s.currency, own)).join('\n') + '\nTotal: ' + formatMoney(total, s.currency, own) + (args.note ? '\nNote: ' + cleanText(args.note, 160) : '') + '\nPlease reply to confirm stock, price and delivery. Thank you.';
    const subject = 'Order request for ' + s.name;
    const { link, label } = handoff(prefs().channel, s.contact, subject, message);
    return { ok: true, seller_id: s.id, seller: s.name, sample: s.sample, channel: label, link, lines, total, total_text: money(total, s.currency), flags, message, subject };
  }

  return { listSellers, compare, checkOrder, sellers };
}
