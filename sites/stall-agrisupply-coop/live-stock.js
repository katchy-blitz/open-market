// The read-only "live price list" tool. Any agent that calls a seller's network can use it to get fresh prices,
// stock and how recently each was confirmed. It only reads the seller's own public inventory.json.
import { evaluateItem, matchItems, mentionedItems, unitPriceFor, cleanText } from './freshness.js';

export function liveStockAction(load) {
  return {
    description: 'Live price list and stock for this seller. Each item says whether stock was confirmed recently, whether the price may be old, the minimum order and any bulk price breaks. Pass an optional item name or the buyer\'s sentence.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Optional item name or sentence' }, qty: { type: 'number', description: 'Optional quantity wanted' } } },
    run: async (args, ctx) => {
      const { inv, now, seller } = await load(ctx);
      const q = args && args.query ? String(args.query) : '';
      const qty = Math.max(1, Number(args && args.qty) || 1);
      let list = inv.items;
      if (q) {
        const m = q.split(/\s+/).length > 4 ? mentionedItems(inv, q) : matchItems(inv, q);
        list = m.length ? m : [];
      }
      return {
        seller: cleanText(seller, 60), currency: inv.currency || 'USD',
        items: list.slice(0, 20).map((it) => { const ev = evaluateItem(it, inv, now, qty); return { item_id: it.id, name: cleanText(it.name, 60), category: it.category || 'produce', unit: cleanText(it.unit || '', 15), price: unitPriceFor(it, qty), list_price: it.price, price_breaks: it.tiers || [], min_order: it.min_order || 1, qty_left: it.qty, availability: ev.availability, price_status: ev.price_status, stock_confirmed: ev.stock_age, price_confirmed: ev.price_age, harvested: ev.harvested, note: ev.note }; }),
        note: list.length ? '' : 'Nothing matching was found in this seller\'s list.',
      };
    },
  };
}
