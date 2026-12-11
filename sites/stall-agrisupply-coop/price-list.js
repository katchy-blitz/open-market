// The live price list. A seller's page, its bridge (what other agents are allowed to call) and the
// shopper's comparison all read prices through the same freshness rules, so they always agree.
import { evaluateItem, matchItems, mentionedItems, unitPriceFor, cleanText, nowFor, ageText, validateInventory } from './freshness.js';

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

// Fetch inventory.json (next to this seller's page) and describe it. Used by the seller's page action and its bridge.
export async function readPriceList(inventoryUrl, opts = {}, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(inventoryUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error('The price list answered ' + res.status + '.');
  const inv = await res.json();
  const problems = validateInventory(inv);
  if (problems.length) throw new Error('The price list is broken: ' + problems[0]);
  return describePriceList(inv, { ...opts, pageUrl: opts.pageUrl ?? new URL('./', inventoryUrl).href });
}
