// The live price list. A seller's page, its bridge (what other agents are allowed to call) and the
// shopper's comparison all read prices through the same freshness rules, so they always agree.
import { evaluateItem, matchItems, mentionedItems, unitPriceFor, cleanText, nowFor, ageText, validateInventory, toItemQty } from './freshness.js';

// Describe one inventory for a reader. `now` is passed in so tests and the demo clock can control it.
export function describePriceList(inv, { query = '', qty = 1, now, pageUrl = '' } = {}) {
  const at = now ?? nowFor(inv);
  const q = String(query || '');
  const want = Math.max(0.1, Number(qty) || 1);
  let list = inv.items;
  if (q) list = q.split(/\s+/).length > 4 ? mentionedItems(inv, q) : matchItems(inv, q);
  const s = inv.seller || {};
  const p = s.profile || {};
  return {
    seller: {
      name: cleanText(s.name, 60), kind: cleanText(s.role_label || s.role, 30), sample: !!inv.sample,
      description: cleanText(s.description, 200), location: cleanText(p.location, 80), hours: cleanText(p.hours, 80),
      delivery: cleanText(p.delivery, 100), payment: cleanText(p.payment, 80),
      page: pageUrl,
      stock_last_confirmed: ageText(at - Date.parse(inv.last_checkin_at || '')),
      suppliers: (s.suppliers || []).map((x) => ({ name: cleanText(x.name, 60), page: x.page })),
    },
    currency: inv.currency || 'USD',
    items: list.slice(0, 20).map((it) => {
      const ev = evaluateItem(it, inv, at, want);
      return {
        item_id: it.id, name: cleanText(it.name, 60), category: it.category || 'produce', unit: cleanText(it.unit || '', 15),
        price: unitPriceFor(it, want), list_price: it.price, price_breaks: it.tiers || [], min_order: it.min_order || 1,
        qty_left: it.qty, availability: ev.availability, price_status: ev.price_status,
        stock_confirmed: ev.stock_age, price_confirmed: ev.price_age, harvested: ev.harvested, note: ev.note,
      };
    }),
    note: list.length ? '' : "Nothing matching was found in this seller's list.",
  };
}

// "Can you supply 100 kg of tomatoes?" Answers from the live list, honestly: yes only when stock was confirmed recently and covers the amount.
// When the seller cannot fill it alone, the answer names its own suppliers so its assistant can ask them for the rest.
export function checkAvailability(inv, { item = '', qty = 1, unit: askedUnit = '' } = {}, { now, pageUrl = '' } = {}) {
  const at = now ?? nowFor(inv);
  let want = Math.max(0.1, Number(qty) || 1);
  const s = inv.seller || {};
  const suppliers = (s.suppliers || []).map((x) => cleanText(x.name, 60));
  const base = { seller: cleanText(s.name, 60), page: pageUrl, requested_qty: want, currency: inv.currency || 'USD' };
  const it = matchItems(inv, String(item || ''))[0];
  if (!it) return { ...base, item: cleanText(item, 60), can_fill: 'not_listed', note: 'This seller does not list that item.', ask_suppliers: suppliers, next_step: suppliers.length ? 'Ask a supplier whether they have it, and say it is not in this seller\'s own stock.' : '' };
  const asked = want; let conv = '';
  if (askedUnit) { const c = toItemQty({ qty: want, unit: askedUnit }, it); if (c.skip) return { ...base, item_id: it.id, item: cleanText(it.name, 60), unit: cleanText(it.unit || '', 15), can_fill: 'unit_mismatch', note: c.skip + ' Ask again in ' + cleanText(it.unit || 'its own unit', 15) + '.' }; want = c.qty; conv = c.note || ''; }
  const ev = evaluateItem(it, inv, at, want);
  const unit = cleanText(it.unit || '', 15), left = typeof it.qty === 'number' ? it.qty : null;
  const up = unitPriceFor(it, want);
  let can = 'yes';
  if (ev.below_minimum) can = 'below_minimum';
  else if (ev.availability === 'unavailable') can = 'no';
  else if (ev.availability === 'insufficient') can = 'partly';
  else if (ev.availability === 'unconfirmed') can = 'unconfirmed';
  const short = can === 'partly' && left !== null ? Math.round((want - left) * 100) / 100 : null;
  const reasons = conv ? [conv] : [];
  if (can === 'partly') reasons.push('Has ' + left + ' ' + unit + ', so ' + short + ' ' + unit + ' short.');
  if (can === 'no') reasons.push('Sold out.');
  if (can === 'unconfirmed') reasons.push('Stock was last confirmed ' + ev.stock_age + ', so it cannot promise this now.');
  if (can === 'below_minimum') reasons.push('Minimum order is ' + it.min_order + ' ' + unit + '.');
  if (ev.price_status !== 'current') reasons.push('Price last confirmed ' + ev.price_age + ' and may have changed.');
  const needsHelp = ['partly', 'no', 'unconfirmed'].includes(can);
  return {
    ...base, requested_qty: want, ...(conv ? { requested_as: asked + ' ' + askedUnit, conversion: conv } : {}), item_id: it.id, item: cleanText(it.name, 60), unit, can_fill: can,
    available_qty: left, shortfall: short, min_order: it.min_order || 1,
    unit_price: up, line_total: Math.round(up * want * 100) / 100, price_status: ev.price_status,
    stock_confirmed: ev.stock_age, price_confirmed: ev.price_age,
    note: reasons.join(' '),
    ask_suppliers: needsHelp ? suppliers : [],
    next_step: needsHelp && suppliers.length ? 'Ask ' + suppliers.join(' or ') + ' whether they can supply ' + (short ?? want) + ' ' + unit + ' of ' + cleanText(it.name, 60) + ', and report both answers.' : '',
  };
}

// Fetch inventory.json (next to this seller's page) and describe it. Used by the seller's page action and its bridge.
export async function readAvailability(inventoryUrl, opts = {}, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(inventoryUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error('The price list answered ' + res.status + '.');
  const inv = await res.json();
  const problems = validateInventory(inv);
  if (problems.length) throw new Error('The price list is broken: ' + problems[0]);
  return checkAvailability(inv, opts, { pageUrl: new URL('./', inventoryUrl).href });
}

export async function readPriceList(inventoryUrl, opts = {}, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(inventoryUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error('The price list answered ' + res.status + '.');
  const inv = await res.json();
  const problems = validateInventory(inv);
  if (problems.length) throw new Error('The price list is broken: ' + problems[0]);
  return describePriceList(inv, { ...opts, pageUrl: opts.pageUrl ?? new URL('./', inventoryUrl).href });
}
