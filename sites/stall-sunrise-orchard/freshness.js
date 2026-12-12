// Stock and price freshness: stale data is never shown as "available".
// Also quantity rules for a farm market: minimum orders and bulk price breaks.

export const DEFAULT_FRESHNESS = { stock_hours: 24, price_days: 7 };

export function cleanText(s, max = 120) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function nowFor(inv, offsetMs = 0) {
  if (inv && inv.sample && inv.demo_now) return Date.parse(inv.demo_now) + offsetMs;
  return Date.now();
}

export function ageText(ms) {
  if (!isFinite(ms)) return 'never confirmed';
  const m = Math.max(0, ms) / 60000;
  if (m < 2) return 'just now';
  if (m < 90) return Math.round(m) + ' minutes ago';
  const h = m / 60;
  if (h < 36) return Math.round(h) + ' hours ago';
  return Math.round(h / 24) + ' days ago';
}

export function validateInventory(inv) {
  const p = [];
  if (!inv || typeof inv !== 'object') return ['Inventory is not a JSON object.'];
  if (!Array.isArray(inv.items)) return ['items[] is missing.'];
  const ids = new Set();
  for (const it of inv.items) {
    if (!it.id || !it.name) p.push('An item has no id or name.');
    if (ids.has(it.id)) p.push('Duplicate item id: ' + it.id);
    ids.add(it.id);
    if (typeof it.price !== 'number' || it.price < 0) p.push((it.name || it.id) + ': price must be a number.');
    for (const t of it.tiers || []) if (!(t.min_qty > 0) || !(t.price >= 0)) p.push((it.name || it.id) + ': a price break is invalid.');
  }
  return p;
}

// Price per unit for the quantity asked (bulk price breaks).
export function unitPriceFor(item, qty) {
  let price = item.price;
  let best = 0;
  for (const t of item.tiers || []) if (qty >= t.min_qty && t.min_qty >= best) { price = t.price; best = t.min_qty; }
  return price;
}

export function evaluateItem(item, inv, now, wantQty = 1) {
  const f = { ...DEFAULT_FRESHNESS, ...(inv.freshness || {}) };
  const stockAt = Date.parse(item.stock_checked_at || inv.last_checkin_at || '');
  const priceAt = Date.parse(item.price_checked_at || inv.last_checkin_at || '');
  const stockAge = isNaN(stockAt) ? Infinity : now - stockAt;
  const priceAge = isNaN(priceAt) ? Infinity : now - priceAt;
  const stockFresh = stockAge <= f.stock_hours * 36e5;
  const priceCurrent = priceAge <= f.price_days * 864e5;
  let availability;
  if (!stockFresh) availability = 'unconfirmed';
  else if (item.in_stock === false || item.qty === 0) availability = 'unavailable';
  else if (typeof item.qty === 'number' && item.qty < wantQty) availability = 'insufficient';
  else availability = 'available';
  const below = item.min_order && wantQty < item.min_order;
  const notes = [];
  if (availability === 'unconfirmed') notes.push('Stock last confirmed ' + ageText(stockAge) + '; the seller will confirm when they reply.');
  if (availability === 'insufficient') notes.push('Only ' + item.qty + ' ' + (item.unit || 'units') + ' left.');
  if (availability === 'unavailable') notes.push('Sold out.');
  if (availability === 'available' && !priceCurrent) notes.push('Price last confirmed ' + ageText(priceAge) + ' and may have changed.');
  if (below) notes.push('Minimum order is ' + item.min_order + ' ' + (item.unit || 'units') + '.');
  const harvested = Date.parse(item.harvested_at || '');
  return {
    availability,
    price_status: priceCurrent ? 'current' : 'may_have_changed',
    below_minimum: !!below,
    stock_age: ageText(stockAge),
    price_age: ageText(priceAge),
    harvested: isNaN(harvested) ? '' : ageText(now - harvested),
    note: notes.join(' '),
  };
}

const stem = (w) => w.replace(/ies$/, 'y').replace(/(?<=.{3})(es|s)$/, '');
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const toks = (s) => norm(s).split(' ').filter(Boolean).map(stem);

// Items ranked by how well they match the words in the query.
export function matchItems(inv, query) {
  const q = norm(query);
  if (!q) return [];
  const qs = toks(query);
  const out = [];
  for (const it of inv.items) {
    let score = 0;
    for (const n of [it.name, ...(it.aliases || [])]) {
      const nt = toks(n);
      if (nt.join(' ') === qs.join(' ')) score = Math.max(score, 100);
      else if (nt.every((w) => qs.includes(w)) && nt.length >= 1 && qs.length <= nt.length + 1) score = Math.max(score, 70);
      else {
        const hit = qs.filter((w) => nt.includes(w)).length;
        if (hit) score = Math.max(score, Math.round((hit / Math.max(qs.length, nt.length)) * 50));
      }
    }
    if (score >= 30) out.push({ item: it, score });
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.item);
}

// Items named anywhere inside a longer sentence ("can you restock 200 kg of tomatoes by Friday").
export function mentionedItems(inv, text) {
  const ts = new Set(toks(text));
  const out = [];
  for (const it of inv.items) {
    let best = 0;
    for (const n of [it.name, ...(it.aliases || [])]) {
      const nt = toks(n);
      if (nt.length && nt.every((w) => ts.has(w))) best = Math.max(best, nt.length);
    }
    if (best) out.push({ item: it, best });
  }
  return out.sort((a, b) => b.best - a.best).map((x) => x.item);
}

// ---- units ----
const UNIT_ALIASES = { kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', kgs: 'kg', tonne: 'ton', tonnes: 'ton', tons: 'ton', crates: 'crate', bags: 'bag', sacks: 'sack', trays: 'tray', cases: 'case', rolls: 'roll', dozens: 'dozen', doz: 'dozen', packs: 'pack', boxes: 'box', bottles: 'bottle', punnets: 'punnet', bunches: 'bunch' };
const normUnit = (u) => { const x = String(u || '').toLowerCase().trim(); return UNIT_ALIASES[x] || x; };

// The wanted quantity in the seller's own unit, or why it cannot be done.
export function toItemQty(want, item) {
  const wu = normUnit(want.unit); const iu = normUnit(item.unit);
  if (!wu || wu === iu) return { qty: want.qty };
  if (item.pack_size && normUnit(item.pack_size.unit) === wu) {
    const packs = Math.ceil(want.qty / item.pack_size.amount);
    return { qty: packs, note: want.qty + ' ' + wu + ' is ' + packs + ' ' + iu + (packs > 1 ? 's' : '') + ' of ' + item.pack_size.amount + ' ' + wu + '.' };
  }
  return { skip: 'Sold per ' + iu + ', you asked in ' + wu + '.' };
}

