// Takes the screenshots for the project page from the running app (node tools/serve-all.mjs must be running).
// The chat scenes use a scripted model so the replies are repeatable; the market, comparison, photos, trust and request scenes are the app itself.
// Run: NODE_PATH=$(npm root -g) node tests/shots.mjs   (writes to ./screenshots-final/)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDeploy, shopperUrl } from '../tools/hosts.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots-final'); mkdirSync(out, { recursive: true });
const SHOP = shopperUrl(loadDeploy());
const j = async (path, method = 'GET', body, key) => { const r = await fetch(SHOP + path.replace(/^\//, ''), { method, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Owner-Key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
const photo = (f) => 'data:image/jpeg;base64,' + readFileSync(f).toString('base64');

// A real stall with photos, made the way a seller would.
const made = await j('/api/stalls', 'POST', { name: 'Ikeja Fresh Basket', kind: 'retailer', prices: 'Tomatoes 2.10 per kg\nEggs 4.80 per dozen\nWhole milk 1.60 per litre', whatsapp: '+2348012345678', location: '14 Allen Avenue, Ikeja, Lagos, Nigeria', hours: 'Mon to Sat 8am to 6pm', delivery: 'Free delivery in Ikeja over 20 USD', payment: 'Pay on delivery or bank transfer' });
const id = made.id || 'ikeja-fresh-basket'; const key = made.owner_key;
if (key) {
  await j('/api/stalls/' + id, 'PUT', { items: (await j('/api/stalls/' + id, 'GET', null, key)).items, confirm_all: true, details: { description: 'Fresh produce and dairy, delivered in Ikeja', location: '14 Allen Avenue, Ikeja, Lagos, Nigeria', hours: 'Mon to Sat 8am to 6pm', delivery: 'Free delivery in Ikeja over 20 USD', payment: 'Pay on delivery or bank transfer', whatsapp: '+2348012345678' } }, key);
  await j('/api/stalls/' + id + '/photos/tomatoes', 'PUT', { keep: [], add: [photo('/tmp/om-tomatoes.jpg')] }, key);
  await j('/api/stalls/' + id + '/photos/eggs', 'PUT', { keep: [], add: [photo('/tmp/om-eggs.jpg')] }, key);
}

const sse = (delta, finish) => 'data: ' + JSON.stringify({ model: 'scripted', choices: [{ index: 0, delta, finish_reason: finish || null }] }) + '\n\n';
const reply = (route, parts) => route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' }, body: parts.join('') + 'data: [DONE]\n\n' });
const say = (route, t) => reply(route, [sse({ content: t }), sse({}, 'stop')]);
const call = (route, name, args) => reply(route, [sse({ tool_calls: [{ index: 0, id: 'c' + Math.random().toString(36).slice(2, 8), type: 'function', function: { name, arguments: JSON.stringify(args) } }] }), sse({}, 'tool_calls')]);
const textOf = (t) => { try { return JSON.parse(t).text || t; } catch { return t; } };
const itemsOf = (txt) => { try { let v = JSON.parse(txt); v = v.result || v; if (typeof v === 'string') v = JSON.parse(v); return v.items || (v.result && v.result.items) || []; } catch { const m = /"items":\[(.*?)\]\}/s.exec(txt); return []; } };
async function ai(route) {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  const raw = route.request().postData(); if (!raw) return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ data: [{ id: 'scripted' }] }) });
  const msgs = JSON.parse(raw).messages; const sys = String((msgs.find((m) => m.role === 'system') || {}).content || ''); const site = (/assistant on the (.+?) website/.exec(sys) || [])[1] || '?';
  const ui = msgs.map((m) => m.role).lastIndexOf('user'); const user = String(msgs[ui].content); const res = msgs.slice(ui + 1).filter((m) => m.role === 'tool').map((m) => String(m.content)); const n = res.length;
  if (site === 'Open Market' && /restock/i.test(user)) return n === 0 ? call(route, 'corner_basket_grocer_stall', { request: 'Can you supply 200 kg of tomatoes by Friday?' }) : say(route, 'I asked Corner Basket Grocer, and it checked with its supplier. Here is what came back:\n\n' + textOf(res[0]));
  if (site === 'Corner Basket Grocer') { if (n === 0) return call(route, 'website_check_availability', { item: 'tomatoes', qty: 200, unit: 'kg' }); if (n === 1) return call(route, 'metro_fresh_wholesale_stall', { request: 'Can you supply 200 kg of tomatoes by Friday?' }); return say(route, 'Our own stock cannot cover 200 kg. Our supplier Metro Fresh Wholesale says: ' + textOf(res[1])); }
  if (site === 'Metro Fresh Wholesale') { if (n === 0) return call(route, 'website_check_availability', { item: 'tomatoes', qty: 200, unit: 'kg' }); const r = (() => { try { let v = JSON.parse(res[0]); return v.result || v; } catch { return {}; } })(); return say(route, 'Metro Fresh Wholesale: ' + (r.can_fill === 'yes' ? 'yes, we can supply 200 kg of ' + r.item + ' at ' + r.currency + ' ' + r.unit_price + ' per ' + r.unit + ', total ' + r.currency + ' ' + r.line_total + '. Stock confirmed ' + r.stock_confirmed + '.' : 'we cannot fill all of it: ' + (r.note || r.can_fill))); }
  return say(route, 'Scripted model.');
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await ctx.route('https://llm.test/**', ai);
await ctx.route('https://open.er-api.com/**', (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }, body: JSON.stringify({ result: 'success', time_last_update_utc: 'Fri, 11 Dec 2026 00:00:01 +0000', rates: { USD: 1 } }) }));
await ctx.addInitScript((host) => { if (location.hostname !== host) return; const p = { id: 'demo', name: 'demo', key: 'sk-test', model: 'scripted', router: 'https://llm.test/v1', runner: false, updatedAt: new Date().toISOString() }; localStorage.setItem('nsweb-byok-profiles-v1', JSON.stringify({ version: 1, selectedId: 'demo', updatedAt: p.updatedAt, profiles: [p] })); }, new URL(SHOP).hostname);
const page = await ctx.newPage(); await page.goto(SHOP);
await page.waitForFunction(() => document.querySelectorAll('.tierbtn .tiersum.ok, .tierbtn .tiersum.warn').length === 4, null, { timeout: 20000 });
await page.waitForTimeout(800);
await page.screenshot({ path: join(out, '1-market-and-chain.png') });

// 2. comparison with photos
await page.check('input[name=buyer][value=home]'); await page.fill('#want-input', '2 kg tomatoes, 1 dozen eggs'); await page.click('#btn-compare');
await page.waitForSelector('#results table.cmp', { timeout: 20000 }); await page.waitForTimeout(1200);
await page.locator('#compare, #results').first().scrollIntoViewIfNeeded();
await (await page.locator('#results').elementHandle()).screenshot({ path: join(out, '2-comparison-with-photos-and-trust.png') });

// 3. order request with the safety warning
await page.locator('#results .order button', { hasText: 'Prepare request' }).first().click();
await page.waitForSelector('#drawer:not([hidden]) .req', { timeout: 15000 }); await page.waitForTimeout(500);
await page.screenshot({ path: join(out, '3-order-request-with-safety-warning.png') });
await page.click('#drawer-close');

// 4 and 5. agents asking agents, with consent
await page.click('button:has-text("New chat")').catch(() => {});
await page.fill('#ns-input', 'Can Corner Basket restock 200 kg of tomatoes by Friday?'); await page.click('#ns-send');
const card = page.locator('.ns-consent').first(); await card.waitFor({ timeout: 25000 }); await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
await page.locator('.assistant-section, #agent-app').first().screenshot({ path: join(out, '4-consent-card-before-agents-talk.png') });
await card.locator('button[data-d=allow]').click();
const second = page.locator('.ns-consent').nth(1); await second.waitFor({ timeout: 30000 }); await second.locator('button[data-d=allow]').click();
await page.waitForFunction(() => /Metro Fresh Wholesale/.test(document.querySelector('#ns-msgs').innerText) && !document.querySelector('#ns-msgs .ns-turn-status'), null, { timeout: 40000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.locator('.assistant-section, #agent-app').first().screenshot({ path: join(out, '5-agents-chain-corner-basket-to-metro-fresh.png') });

// 6. trust facts and the report link on the real stall
await page.evaluate(() => window.scrollTo(0, 0)); await page.click('.tierbtn:has-text("Retailers")').catch(() => {});
const stall = page.locator('.seller[data-id="' + id + '"]'); await stall.waitFor({ timeout: 10000 });
await stall.locator('.trust summary').first().click(); await stall.scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
await stall.screenshot({ path: join(out, '6-seller-trust-facts.png') });

// 7. the seller adds photos in Manage
if (key) {
  await page.evaluate(([i, k, n]) => { const s = JSON.parse(localStorage.getItem('openmarket.mystalls.v1') || '[]'); if (!s.some((x) => x.id === i)) { s.push({ id: i, name: n, url: '', key: k }); localStorage.setItem('openmarket.mystalls.v1', JSON.stringify(s)); } }, [id, key, 'Ikeja Fresh Basket']);
  await page.reload(); await page.waitForSelector('#rail [data-section=sell]'); await page.click('#rail [data-section=sell]'); await page.waitForSelector('#drawer:not([hidden])');
  await page.click('.mystall:has-text("Ikeja Fresh Basket") button:has-text("Manage")'); await page.waitForSelector('#mg-items .mgitem', { timeout: 10000 }); await page.waitForSelector('#mg-items .ph-row .thumb', { timeout: 10000 });
  await page.locator('#drawer').screenshot({ path: join(out, '7-seller-manage-with-photos.png') });
}
await browser.close(); console.log('Screenshots written to ' + out);
