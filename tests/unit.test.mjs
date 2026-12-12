// Fast checks with no browser. Run:  node tools/build.mjs && node --test tests/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { evaluateItem, matchItems, mentionedItems, ageText, unitPriceFor } from '../shared/freshness.js';
import { formatMoney } from '../shared/prefs.js';
import { parsePriceList, makeNetwork, toolNameFor } from '../shared/stall-kit.js';
import { parseWants } from '../shared/wants.js';
import { createMarket, handoff } from '../shared/market-core.js';
import { describePriceList, readPriceList } from '../shared/price-list.js';
import { checkSchema, validateData } from '../vendor/agentify-website/runtime/actions.js';
import { STALLS, DEMO_NOW } from '../tools/sample-stalls.mjs';
import { SAMPLE_PORTS } from '../tools/hosts.mjs';
const portOf = (s) => SAMPLE_PORTS[s.slug];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse(DEMO_NOW);
const ago = (h) => new Date(NOW - h * 3600e3).toISOString();
const inv = (over = {}) => ({ freshness: { stock_hours: 24, price_days: 7 }, last_checkin_at: ago(1), items: [], ...over });
const readInv = async (dir) => JSON.parse(await readFile(join(root, 'sites', dir, 'inventory.json'), 'utf8'));

// ---- freshness: stale data is never shown as available ----
test('fresh in-stock item is available', () => {
  const ev = evaluateItem({ id: 'a', name: 'A', price: 1, qty: 10, stock_checked_at: ago(2), price_checked_at: ago(2) }, inv(), NOW, 5);
  assert.equal(ev.availability, 'available'); assert.equal(ev.price_status, 'current');
});
test('old stock check is unconfirmed, never available', () => {
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, qty: 10, stock_checked_at: ago(72), price_checked_at: ago(2) }, inv(), NOW).availability, 'unconfirmed');
});
test('old price is flagged', () => {
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, qty: 10, stock_checked_at: ago(2), price_checked_at: ago(9 * 24) }, inv(), NOW).price_status, 'may_have_changed');
});
test('insufficient, sold out and below-minimum', () => {
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, qty: 8, stock_checked_at: ago(1) }, inv(), NOW, 10).availability, 'insufficient');
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, in_stock: false, qty: 0, stock_checked_at: ago(1) }, inv(), NOW).availability, 'unavailable');
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, qty: 99, min_order: 5, stock_checked_at: ago(1) }, inv(), NOW, 2).below_minimum, true);
});
test('seller-set freshness limits are respected', () => {
  assert.equal(evaluateItem({ id: 'a', name: 'A', price: 1, qty: 1, stock_checked_at: ago(30), price_checked_at: ago(30) }, inv({ freshness: { stock_hours: 48, price_days: 14 } }), NOW).availability, 'available');
});
test('bulk price breaks and age text', () => {
  const it = { price: 2.4, tiers: [{ min_qty: 50, price: 2 }, { min_qty: 200, price: 1.7 }] };
  assert.equal(unitPriceFor(it, 5), 2.4); assert.equal(unitPriceFor(it, 50), 2); assert.equal(unitPriceFor(it, 250), 1.7);
  assert.equal(ageText(3 * 864e5), '3 days ago');
});
test('item matching handles plurals and does not confuse seedlings with tomatoes', async () => {
  assert.equal(matchItems(await readInv('stall-green-valley-farm'), 'tomatoes')[0].id, 'vine-tomatoes');
  assert.equal(matchItems(await readInv('stall-agrisupply-coop'), 'tomatoes').length, 0);
  assert.equal(mentionedItems(await readInv('stall-metro-fresh-wholesale'), 'can you restock 200 kg of tomatoes by Friday')[0].id, 'tomato-crate');
});

// ---- money, parsing ----
test('money: rates are fetched automatically, cached, and never invented', async () => {
  const { ensureRates, convert } = await import('../shared/prefs.js');
  let calls = 0;
  const fake = async () => { calls++; return { json: async () => ({ result: 'success', time_last_update_utc: 'Thu, 10 Dec 2026 00:00:01 +0000', rates: { USD: 1, NGN: 1500, EUR: 0.75 } }) }; };
  const r = await ensureRates({ fetchImpl: fake }); assert.equal(r.rates.NGN, 1500); await ensureRates({ fetchImpl: fake }); assert.equal(calls, 1, 'second call uses the cache');
  const prefs = { currency: 'NGN', rates: r.rates };
  assert.match(formatMoney(44, 'USD', prefs), /66,000/);
  assert.match(formatMoney(75, 'EUR', prefs), /150,000/, 'euro prices convert through the dollar rate');
  assert.equal(convert(1, 'USD', 'JPY', r.rates), null);
  assert.equal(formatMoney(44, 'USD', { currency: 'JPY', rates: r.rates }), '$44.00', 'unknown currency keeps the seller currency');
  const broken = await ensureRates({ force: true, fetchImpl: async () => { throw new Error('offline'); } }); assert.equal(broken.rates.NGN, 1500, 'keeps the last good rates when offline');
});
test('money: dollars by default; converted only with a rate you set', () => {
  assert.equal(formatMoney(44, 'USD', { currency: 'USD', rate: 1 }), '$44.00');
  assert.match(formatMoney(44, 'USD', { currency: 'NGN', rate: 1500 }), /66,000/);
  assert.equal(formatMoney(44, 'EUR', { currency: 'NGN', rate: 1500 }), '€44.00');
});
test('price list text parsing', () => {
  const by = Object.fromEntries(parsePriceList('Tomatoes 2.40 per kg\nEggs $4.20 / dozen\n- Fertilizer 50kg bag: 38\nnonsense').map((x) => [x.name, x]));
  assert.equal(by.Tomatoes.price, 2.4); assert.equal(by.Tomatoes.unit, 'kg'); assert.equal(by.Eggs.unit, 'dozen');
});
test('shopping list parsing', () => {
  assert.deepEqual(parseWants('Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes'), [{ query: 'salmon', qty: 2, unit: 'kg' }, { query: 'eggs', qty: 1, unit: 'dozen' }, { query: 'tomatoes', qty: 3, unit: 'kg' }]);
});

// ---- the market, over a fake web that serves the real built site folders ----
const sellers = STALLS.map((s) => ({ id: s.slug, name: s.spec.name, role: s.spec.role, base: `http://localhost:${portOf(s)}/`, sample: true }));
const fetchJson = async (url) => { const u = new URL(url); const st = STALLS.find((s) => String(portOf(s)) === u.port); return JSON.parse(await readFile(join(root, 'sites', st.dir, u.pathname.slice(1)), 'utf8')); };
const market = (o = {}) => { const b = { buyer: o.buyer || 'home' }; return createMarket({ sellers, fetchJson, clock: { offset: o.offset || 0 }, overrides: o.overrides || {}, getPrefs: () => o.prefs || { currency: 'USD', rate: 1, channel: 'whatsapp' }, getBuyer: () => b.buyer }); };
const by = (r, id) => r.orders.find((x) => x.seller_id === id);

test('home buyer buys from retailers; wholesalers are skipped as bulk-only', async () => {
  const r = await market().compare([{ query: 'salmon', qty: 2, unit: 'kg' }, { query: 'eggs', qty: 1, unit: 'dozen' }, { query: 'tomatoes', qty: 3, unit: 'kg' }]);
  assert.equal(by(r, 'corner-basket-grocer').total_text, '$68.80'); assert.equal(by(r, 'village-green-market').total_text, '$5.10'); assert.equal(r.grand_total_text, '$73.90');
  assert.equal(r.orders.some((o) => ['farm', 'fishery', 'wholesaler'].includes(o.kind)), false, 'no one skips the chain');
  assert.ok(r.skipped.some((s) => /Metro/.test(s.seller) && /Wholesale, bulk only\. Minimum order is 2 crate \(40 kg\)/.test(s.reason)));
  assert.ok(r.other_kinds_hidden.includes('Green Valley Farm'), 'farms are not offered to households');
});
test('a household that orders in bulk may buy from a wholesaler', async () => {
  const r = await market().compare([{ query: 'tomatoes', qty: 40, unit: 'kg' }]);
  assert.equal(by(r, 'metro-fresh-wholesale').total_text, '$104.00'); assert.equal(r.orders.length, 1);
});
test('shops and kitchens buy from wholesalers, never from farms', async () => {
  const r = await market({ buyer: 'shop' }).compare([{ query: 'tomatoes', qty: 200, unit: 'kg' }, { query: 'potatoes', qty: 50, unit: 'kg' }]);
  assert.equal(by(r, 'metro-fresh-wholesale').total_text, '$532.00'); assert.equal(r.orders.length, 1); assert.equal(r.grand_total_text, '$532.00');
  assert.ok(r.other_kinds_hidden.includes('Green Valley Farm') && r.other_kinds_hidden.includes('Corner Basket Grocer'));
  const fish = await market({ buyer: 'shop' }).compare([{ query: 'salmon', qty: 10, unit: 'kg' }]);
  assert.equal(by(fish, 'coastline-seafood-wholesale').total_text, '$190.00');
});
test('wholesalers buy from farms and fisheries; the cheaper unconfirmed seller is explained', async () => {
  const r = await market({ buyer: 'wholesaler' }).compare([{ query: 'tomatoes', qty: 500, unit: 'kg' }, { query: 'potatoes', qty: 1000, unit: 'kg' }]);
  assert.equal(by(r, 'green-valley-farm').total_text, '$850.00'); assert.equal(by(r, 'sunrise-orchard').total_text, '$900.00'); assert.equal(r.grand_total_text, '$1,750');
  assert.ok(r.skipped.some((s) => /Sunrise/.test(s.seller) && /Cheaper \(\$800\.00 total\) but stock is not confirmed recently/.test(s.reason)));
});
test('farm buyer gets supplies at bulk prices; a household is not offered them', async () => {
  assert.equal((await market({ buyer: 'farm' }).compare([{ query: 'fertilizer', qty: 30, unit: 'bag' }, { query: 'layer feed', qty: 40, unit: 'bag' }])).grand_total_text, '$1,640');
  assert.equal((await market().compare([{ query: 'fertilizer', qty: 30, unit: 'bag' }])).orders.length, 0);
});
test('a sold-out override and the passage of time are both caught', async () => {
  const r = await market({ buyer: 'wholesaler', overrides: { 'green-valley-farm': { 'vine-tomatoes': 'sold_out' } } }).compare([{ query: 'tomatoes', qty: 200, unit: 'kg' }]);
  assert.ok(r.skipped.some((s) => /Green Valley/.test(s.seller) && /Sold out/.test(s.reason)));
  const late = await market({ buyer: 'shop', offset: 3 * 864e5 }).compare([{ query: 'onions', qty: 100, unit: 'kg' }]);
  assert.match(JSON.stringify(late), /not confirmed recently|Stock last confirmed/);
});
test('an order is re-checked now, enforces the chain, and the message stays in the seller currency', async () => {
  const m = market({ prefs: { currency: 'NGN', rate: 1500, channel: 'email' } });
  const ok = await m.checkOrder({ seller_id: 'corner-basket-grocer', lines: [{ item_id: 'salmon', qty: 2 }] });
  assert.equal(ok.ok, true); assert.match(ok.total_text, /87,000/); assert.match(ok.link, /^mailto:/); assert.match(decodeURIComponent(ok.link), /\$58\.00/);
  assert.match((await m.checkOrder({ seller_id: 'green-valley-farm', lines: [{ item_id: 'vine-tomatoes', qty: 10 }] })).reason, /does not sell to this kind of buyer/);
  assert.match((await m.checkOrder({ seller_id: 'metro-fresh-wholesale', lines: [{ item_id: 'tomato-crate', qty: 1 }] })).reason, /Wholesale, bulk only/);
  assert.equal((await m.checkOrder({ seller_id: 'nobody', lines: [] })).ok, false);
  assert.match((await market({ buyer: 'wholesaler' }).checkOrder({ seller_id: 'blue-harbor-fish', lines: [{ item_id: 'prawns', qty: 1 }] })).reason, /Sold out/);
});
test('handoff links', () => {
  assert.match(handoff('whatsapp', { whatsapp: '+1 555 0100' }, 's', 'hi').link, /^https:\/\/wa\.me\/15550100\?text=hi/);
  assert.match(handoff('sms', { sms: '+15550100' }, 's', 'hi').link, /^sms:\+15550100/);
});

// ---- the live price list that other agents get ----
test('the price list says how fresh each item is, and the bridge reads the same thing', async () => {
  const sunrise = await readInv('stall-sunrise-orchard');
  const d = describePriceList(sunrise, { query: 'tomatoes', qty: 20, now: NOW });
  assert.equal(d.items[0].availability, 'unconfirmed'); assert.match(d.items[0].note, /last confirmed/);
  const fake = async () => ({ ok: true, json: async () => sunrise });
  const viaBridge = await readPriceList('http://localhost:8082/inventory.json', { query: 'tomatoes', qty: 20 }, fake);
  assert.equal(viaBridge.seller.name, 'Sunrise Orchard and Fields'); assert.equal(viaBridge.items[0].item_id, 'hothouse-tomatoes');
});

// ---- the official format ----
test('every action schema passes the official runtime checks, and agentTools match', async () => {
  const { MarketPage, App } = await import('../sites/shopper/market.js');
  App.page = new MarketPage({ sellers, fetchJson });
  const { registerActions } = await import('../sites/shopper/site-actions.js');
  const defs = []; registerActions({ register: (d) => defs.push(d) });
  const manifest = JSON.parse(await readFile(join(root, 'sites/shopper/agent-manifest.json'), 'utf8'));
  assert.deepEqual(defs.map((d) => d.name).sort(), [...manifest.actions.agentTools].sort());
  for (const d of defs) { checkSchema(d.inputSchema); assert.ok(['read', 'write', 'irreversible'].includes(d.effect)); }
  assert.equal(defs.find((d) => d.name === 'prepare_order').effect, 'irreversible');
  assert.equal(defs.find((d) => d.name === 'list_sellers').effect, 'read');
  const prep = defs.find((d) => d.name === 'prepare_order');
  validateData(prep.inputSchema, { seller_id: 'blue-harbor-fish', lines: [{ item_id: 'salmon', qty: 2 }] }); // does not throw
  assert.throws(() => validateData(prep.inputSchema, { seller_id: 'made-up', lines: [{ item_id: 'x', qty: 1 }] }), /seller_id/, 'an invented seller is refused before anything runs');
});
test('seller networks name their suppliers as partners with labels and allowed origins', () => {
  const u = (slug) => 'http://localhost:' + SAMPLE_PORTS[slug] + '/' + slug.replace(/-/g, '_') + '_stall';
  const net = makeNetwork({ slug: 'metro-fresh-wholesale', name: 'Metro Fresh Wholesale', role: 'wholesaler', offers: 'produce', suppliers: [{ name: 'Green Valley Farm', network_url: u('green-valley-farm') }] });
  assert.deepEqual(net.tools[0].tools, [u('green-valley-farm')]); assert.equal(net.link_labels[u('green-valley-farm')], 'Green Valley Farm');
  assert.equal(toolNameFor(u('green-valley-farm')), 'green_valley_farm_stall');
});
test("Cognizant's own network checker accepts every site", () => {
  const out = execFileSync(process.execPath, [join(root, 'tools/build.mjs')], { encoding: 'utf8' });
  assert.equal((out.match(/checked ok/g) || []).length, 9); assert.doesNotMatch(out, /WARN|ERROR/i);
});

// ---- v0.10: supply check, photos, trust ----
import { checkAvailability } from '../shared/price-list.js';
import { readPhoto, photoFiles } from '../tools/photos.mjs';
import { trustOf } from '../tools/trust.mjs';

const invFor = (items, suppliers = []) => ({ version: 2, currency: 'USD', last_checkin_at: '2026-12-12T08:00:00Z', demo_now: '2026-12-12T09:00:00Z', seller: { name: 'Test Wholesale', suppliers }, items });
const fresh = { stock_checked_at: '2026-12-12T07:00:00Z', price_checked_at: '2026-12-12T07:00:00Z' };

test('supply check: yes, partly, no, below minimum, not listed, and suppliers named only when needed', () => {
  const inv = invFor([
    { id: 'tom', name: 'Tomatoes', unit: 'kg', price: 2, min_order: 10, qty: 80, ...fresh },
    { id: 'rice', name: 'Rice', unit: 'bag', price: 30, qty: 0, in_stock: false, ...fresh },
    { id: 'old', name: 'Onions', unit: 'kg', price: 1, qty: 500, stock_checked_at: '2026-12-01T00:00:00Z', price_checked_at: '2026-12-01T00:00:00Z' },
  ], [{ name: 'Green Valley Farm', page: 'https://x/' }]);
  const at = Date.parse('2026-12-12T09:00:00Z');
  const c = (item, qty) => checkAvailability(inv, { item, qty }, { now: at });
  assert.equal(c('tomatoes', 50).can_fill, 'yes'); assert.deepEqual(c('tomatoes', 50).ask_suppliers, []);
  const p = c('tomatoes', 100); assert.equal(p.can_fill, 'partly'); assert.equal(p.shortfall, 20); assert.deepEqual(p.ask_suppliers, ['Green Valley Farm']); assert.match(p.next_step, /Green Valley Farm/);
  assert.equal(c('tomatoes', 5).can_fill, 'below_minimum');
  assert.equal(c('rice', 3).can_fill, 'no');
  assert.equal(c('onions', 10).can_fill, 'unconfirmed');
  assert.equal(c('saffron', 1).can_fill, 'not_listed');
});

test('photos: only small real JPEG data URLs pass, and files are written with paths on the item', () => {
  const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 1)]).toString('base64');
  assert.ok(readPhoto(jpeg));
  assert.equal(readPhoto('data:image/png;base64,AAAA'), null);
  assert.equal(readPhoto('data:image/jpeg;base64,' + Buffer.alloc(300, 7).toString('base64')), null, 'no JPEG signature');
  assert.equal(readPhoto('data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(95 * 1024)]).toString('base64')), null, 'too large');
  const { items, files } = photoFiles([{ id: 'eggs', name: 'Eggs', images: [jpeg, jpeg, jpeg] }, { id: 'nope', name: 'Nope' }], false);
  assert.deepEqual(items[0].images, ['img/eggs-1.jpg', 'img/eggs-2.jpg']); assert.deepEqual(Object.keys(files).sort(), ['img/eggs-1.jpg', 'img/eggs-2.jpg']); assert.equal(items[1].images, undefined);
  const s = photoFiles([{ id: 'tomatoes', name: 'Vine tomatoes' }], true); assert.deepEqual(s.items[0].images, ['img/tomatoes.svg']);
});

test('trust facts: new, active, reported and checked stalls are labelled from facts, not a score', () => {
  const old = new Date(Date.now() - 40 * 864e5).toISOString(), recent = new Date(Date.now() - 2 * 864e5).toISOString();
  const data = (hist) => ({ spec: { profile: { location: '1 Road, Town, Nigeria' }, contact: { whatsapp: '+1555' } }, items: [{ images: ['img/a.jpg'] }], history: hist });
  assert.equal(trustOf({ id: 'a', created: new Date().toISOString() }, data([])).label, 'new');
  const active = trustOf({ id: 'b', created: old }, data([{ at: old, kind: 'created' }, { at: recent, kind: 'price' }, { at: recent, kind: 'stock' }, { at: recent, kind: 'confirm' }]));
  assert.equal(active.label, 'active'); assert.equal(active.updates, 3); assert.equal(active.photos, 1); assert.equal(active.address, '1 Road, Town, Nigeria');
  assert.equal(trustOf({ id: 'c', created: old }, data([{ at: old, kind: 'created' }])).label, 'quiet');
  assert.equal(trustOf({ id: 'd', created: old, verified: { by: 'Open Market', at: recent } }, data([])).label, 'verified');
});

test('supply check converts the buyer\'s unit: 200 kg of tomatoes sold in 20 kg crates is 10 crates', () => {
  const inv = invFor([{ id: 'tom', name: 'Tomatoes', unit: 'crate', pack_size: { amount: 20, unit: 'kg' }, price: 40, min_order: 2, qty: 6, ...fresh }]);
  const at = Date.parse('2026-12-12T09:00:00Z');
  const r = checkAvailability(inv, { item: 'tomatoes', qty: 200, unit: 'kg' }, { now: at });
  assert.equal(r.requested_qty, 10); assert.equal(r.can_fill, 'partly'); assert.equal(r.shortfall, 4); assert.match(r.conversion, /10 crate/);
  assert.equal(checkAvailability(inv, { item: 'tomatoes', qty: 5, unit: 'dozen' }, { now: at }).can_fill, 'unit_mismatch');
});
