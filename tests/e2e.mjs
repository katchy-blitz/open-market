// End-to-end check in a real browser. The AI provider is replaced by a scripted fake that speaks the same
// streaming protocol, so the OFFICIAL runtime runs for real: tool calls, the consent cards, the confirmation
// dialog, the seller bridges and the three-site chain. Start the sites first:  node tools/serve-all.mjs
// Run:  NODE_PATH=$(npm root -g) node tests/e2e.mjs
import { rmSync as rmS } from 'node:fs';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');

import http from 'node:http';
import https from 'node:https';
import { loadDeploy, shopperUrl, sellerUrl } from '../tools/hosts.mjs';
// Local mode: ports on localhost. Public mode (OPEN_MARKET_DOMAIN=openmarket.test OPEN_MARKET_SCHEME=https): every site on its own https host.
const D = loadDeploy(); const SHOP = shopperUrl(D); const SELLER = (slug) => sellerUrl(slug, D);
const PUBLIC_TEST = D.mode === 'public';
const SHOP_HOST = new URL(SHOP).hostname;
// A fetch that reaches the test server even when the host name only resolves inside the browser.
const nfetch = (u) => (!PUBLIC_TEST ? fetch(u) : new Promise((resolve, reject) => {
  const url = new URL(u); const mod = url.protocol === 'https:' ? https : http;
  const rq = mod.request({ host: '127.0.0.1', port: url.port || (url.protocol === 'https:' ? 443 : 80), path: url.pathname + url.search, headers: { Host: url.host }, servername: url.hostname, rejectUnauthorized: false }, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve({ ok: r.statusCode < 400, status: r.statusCode, json: async () => JSON.parse(b), text: async () => b })); });
  rq.on('error', reject); rq.end();
}));
const shots = new URL('./screenshots/', import.meta.url).pathname; mkdirSync(shots, { recursive: true });
const fakeCalls = []; // what the fake AI was asked, for the checks below

// ---- the fake AI ----
const sse = (delta, finish) => 'data: ' + JSON.stringify({ model: 'fake', choices: [{ index: 0, delta, finish_reason: finish || null }] }) + '\n\n';
const reply = (route, parts) => route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' }, body: parts.join('') + 'data: [DONE]\n\n' });
const say = (route, text) => reply(route, [sse({ content: text }), sse({}, 'stop')]);
const call = (route, name, args) => reply(route, [sse({ tool_calls: [{ index: 0, id: 'c' + Math.random().toString(36).slice(2, 8), type: 'function', function: { name, arguments: JSON.stringify(args) } }] }), sse({}, 'tool_calls')]);

async function fakeAi(route) {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  const raw = route.request().postData();
  if (!raw) return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ data: [{ id: 'test/model' }] }) }); // the runtime may probe the model list
  const body = JSON.parse(raw);
  const msgs = body.messages;
  const sys = String((msgs.find((m) => m.role === 'system') || {}).content || '');
  const site = (/assistant on the (.+?) website/.exec(sys) || [])[1] || '?';
  const ui = msgs.map((m) => m.role).lastIndexOf('user');
  const user = String(msgs[ui].content);
  const results = msgs.slice(ui + 1).filter((m) => m.role === 'tool').map((m) => String(m.content));
  fakeCalls.push({ site, user, results });
  const n = results.length;
  if (site === 'Open Market') {
    if (/dinner for six/i.test(user)) return n === 0 ? call(route, 'website_compare_sellers', { wants: [{ query: 'salmon', qty: 2, unit: 'kg' }, { query: 'eggs', qty: 1, unit: 'dozen' }, { query: 'tomatoes', qty: 3, unit: 'kg' }] }) : say(route, 'Compared. Corner Basket Grocer has the salmon and tomatoes and Village Green Market has the eggs.');
    if (/order the salmon/i.test(user)) return n === 0 ? call(route, 'website_prepare_order', { seller_id: 'corner-basket-grocer', lines: [{ item_id: 'salmon', qty: 2 }] }) : say(route, 'RESULT ' + results[0].slice(0, 400));
    if (/restock/i.test(user)) return n === 0 ? call(route, 'corner_basket_grocer_stall', { request: 'Can you restock 200 kg of tomatoes by Friday?' }) : say(route, 'Corner Basket says: ' + results[0].slice(0, 600));
    if (/tomato price from the stale seller/i.test(user)) return say(route, 'ok');
  }
  if (site === 'Corner Basket Grocer') {
    if (n === 0) return call(route, 'website_get_price_list', { query: 'tomatoes' });
    if (n === 1) return call(route, 'metro_fresh_wholesale_stall', { request: 'Do you have 200 kg of tomatoes for Friday?' });
    return say(route, 'Our supplier Metro Fresh Wholesale said: ' + results[1].slice(0, 500));
  }
  if (site === 'Metro Fresh Wholesale') {
    if (n === 0) return call(route, 'website_get_price_list', { query: 'tomatoes', qty: 10 });
    return say(route, 'Metro has crates of tomatoes. Raw: ' + results[0].slice(0, 700));
  }
  return say(route, 'I am a fake model with nothing to say for: ' + user.slice(0, 60));
}

// ---- helpers ----
let failures = 0;
const step = async (name, fn) => { try { await fn(); console.log('  pass  ' + name); } catch (e) { failures++; console.log('  FAIL  ' + name + '\n        ' + String(e.message).split('\n').slice(0, 4).join('\n        ')); } };

const browser = await chromium.launch(PUBLIC_TEST ? { args: ['--host-resolver-rules=MAP ' + D.domain + ' 127.0.0.1,MAP *.' + D.domain + ' 127.0.0.1'] } : {});
const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
await ctx.route('https://llm.test/**', fakeAi);
await ctx.route('https://open.er-api.com/**', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }, body: JSON.stringify({ result: 'success', time_last_update_utc: 'Thu, 10 Dec 2026 00:00:01 +0000', rates: { USD: 1, NGN: 1500, EUR: 0.9 } }) }));
await ctx.addInitScript((shopHost) => {
  if (location.hostname !== shopHost) return;
  const profile = { id: 'e2e', name: 'e2e', key: 'sk-test', model: 'test/model', router: 'https://llm.test/v1', runner: false, updatedAt: new Date().toISOString() };
  localStorage.setItem('nsweb-byok-profiles-v1', JSON.stringify({ version: 1, selectedId: 'e2e', updatedAt: profile.updatedAt, profiles: [profile] }));
}, SHOP_HOST);
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) problems.push('console: ' + m.text().slice(0, 200)); });

console.log('Open Market end-to-end');
await page.goto(SHOP);
await page.waitForFunction(() => document.querySelectorAll('.tierbtn .tiersum.ok, .tierbtn .tiersum.warn').length === 4, null, { timeout: 15000 });
const reqCount = async () => Number((await page.textContent('#rail [data-section=requests] .badge-n')) || 0);
const openRail = async (id) => { await page.click('#rail [data-section=' + id + ']'); await page.waitForSelector('#drawer:not([hidden])'); };

await step('page loads, the assistant connects, no errors', async () => {
  await page.waitForFunction(() => /connected/i.test(document.querySelector('#assistant-status').textContent), null, { timeout: 15000 });
  assert.deepEqual(problems, []);
});
await step('the market is laid out as the supply chain, with a Sample label on every stall and none by the heading', async () => {
  const tiers = await page.locator('.tierbtn strong').allTextContents();
  assert.deepEqual(tiers, ['Farms and fisheries', 'Wholesalers', 'Retailers', 'Farm suppliers']);
  assert.equal(await page.locator('.seller').count(), 0, 'stalls stay hidden until a group is opened');
  assert.match((await page.locator('.tierbtn .count').allTextContents()).join(','), /3 stalls,2 stalls,2 stalls,1 stall/);
  await page.locator('.tierbtn').nth(1).click(); assert.equal(await page.locator('.seller').count(), 2);
  for (const i of [0, 2, 3]) await page.locator('.tierbtn').nth(i).click();
  assert.equal(await page.locator('.seller .sample-tag').count(), 8);
  assert.equal(await page.locator('#h-market ~ .sample-tag, .market-head .sample-tag').count(), 0);
  assert.equal(await page.locator('.seller .state.load').count(), 0, 'no stall is left saying it is still checking');
});
await step('every seller says how fresh its stock is, and stale ones are flagged', async () => {
  const t = (await page.locator('.seller .state').allTextContents()).join(' | ');
  assert.match(t, /1 of 4 items not confirmed recently/); assert.match(t, /1 of 6 items not confirmed recently/);
});
await step('the side panel collapses and expands', async () => {
  await page.click('#rail-toggle'); const closed = await page.evaluate(() => document.body.classList.contains('rail-open'));
  await page.click('#rail-toggle'); const open = await page.evaluate(() => document.body.classList.contains('rail-open'));
  assert.notEqual(closed, open);
});
await step('side panel has an icon rail for requests, history, account, settings, sell and about', async () => {
  const ids = await page.locator('#rail [data-section]').evaluateAll((b) => b.map((x) => x.dataset.section));
  assert.deepEqual(ids, ['market', 'requests', 'history', 'account', 'settings', 'sell', 'about']);
  assert.equal(await page.locator('#rail [data-section] svg').count(), 7);
});

const compare = async (buyer, idx = 0) => { await page.check('input[name=buyer][value=' + buyer + ']'); await page.locator('#chips .chip').nth(idx).click(); await page.waitForSelector('#results .order', { timeout: 15000 }); return page.textContent('#results'); };
await step('home buyer: retailers only, wholesalers explained as bulk-only, farms never offered', async () => {
  const t = await compare('home');
  assert.match(t, /Corner Basket Grocer[\s\S]*\$68\.80/); assert.match(t, /Village Green Market[\s\S]*\$5\.10/); assert.match(t, /All together: \$73\.90/);
  assert.match(t, /Wholesale, bulk only/); assert.doesNotMatch(t, /Green Valley Farm Sample/);
  assert.match(await page.textContent('#who'), /retailers/);
});
await step('a household that orders in bulk may buy from a wholesaler', async () => {
  const t = await compare('home', 1); assert.match(t, /Metro Fresh Wholesale/); assert.match(t, /\$104\.00/);
});
await step('shop buyer: wholesalers only, with the bulk price break', async () => {
  const t = await compare('shop'); assert.match(t, /Metro Fresh Wholesale/); assert.match(t, /\$532\.00/); assert.doesNotMatch(t, /Green Valley Farm Sample/);
});
await step('wholesale buyer: farms, and the cheaper unconfirmed seller is explained', async () => {
  const t = await compare('wholesaler'); assert.match(t, /Green Valley Farm/); assert.match(t, /Cheaper \(\$800\.00 total\) but stock is not confirmed recently/); assert.match(t, /All together: \$1,750/);
});
await step('farm buyer gets supplies at bulk prices', async () => {
  const t = await compare('farm'); assert.match(t, /AgriSupply Co-op/); assert.match(t, /\$1,640/);
});
await step('page button prepares a request, which opens in the side panel with a WhatsApp send link', async () => {
  await compare('home');
  await page.click('#results button:has-text("Prepare request for Corner Basket Grocer")');
  await page.waitForSelector('#drawer:not([hidden]) .req');
  assert.match(await page.textContent('#drawer .req .safety'), /Before you pay: check this seller is genuine/);
  assert.equal(await reqCount(), 1);
  const href = await page.getAttribute('#drawer-body .req a.send', 'href');
  assert.match(href, /^https:\/\/wa\.me\/\?text=/); assert.match(decodeURIComponent(href), /2 kg Salmon fillet @ \$29\.00 = \$58\.00/);
  await page.screenshot({ path: shots + '02-requests-panel.png' });
  await page.click('#drawer-close');
});
await page.screenshot({ path: shots + '01-shopper.png', fullPage: true });

const ask = async (text) => { await page.fill('#ns-input', text); await page.click('#ns-send'); };

await step('assistant compares through the same action and fills the page', async () => {
  await ask('Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes');
  await page.waitForFunction(() => /Compared\./.test(document.querySelector('#ns-msgs').innerText), null, { timeout: 20000 });
  const called = fakeCalls.find((c) => /dinner/i.test(c.user) && c.results.length);
  assert.ok(called && /Corner Basket Grocer/.test(called.results[0]), 'the tool result reached the model');
});
await step('ordering asks for confirmation, shows readable details, and prepares only after you confirm', async () => {
  const before = await reqCount();
  await ask('Order the salmon from Corner Basket Grocer');
  await page.waitForSelector('dialog.assistant-review[open]', { timeout: 20000 });
  const d = await page.innerText('dialog.assistant-review');
  assert.match(d, /Prepare this request\?/); assert.match(d, /Corner Basket Grocer/); assert.match(d, /\$58\.00/);
  await page.screenshot({ path: shots + '03-confirm.png' });
  assert.equal(await reqCount(), before, 'nothing prepared before confirming');
  await page.click('dialog.assistant-review button:has-text("Prepare the request")');
  await page.waitForFunction((n) => Number(document.querySelector('#rail [data-section=requests] .badge-n').textContent) === n + 1, before, { timeout: 15000 });
  await page.click('#drawer-close');
});
await step('declining the confirmation prepares nothing', async () => {
  const before = await reqCount();
  await ask('Order the salmon from Corner Basket Grocer please');
  await page.waitForSelector('dialog.assistant-review[open]', { timeout: 20000 });
  await page.click('dialog.assistant-review button:has-text("Don\'t prepare")');
  await page.waitForTimeout(1500);
  assert.equal(await reqCount(), before);
});
await step('three-site chain: shopper asks the grocer, the grocer asks the wholesaler, each after a consent card', async () => {
  await ask('Can Corner Basket restock 200 kg of tomatoes by Friday?');
  const card = page.locator('.ns-consent').first();
  await card.waitFor({ timeout: 20000 });
  assert.match(await card.innerText(), /Corner Basket Grocer/); assert.match(await card.innerText(), new RegExp(new URL(SELLER('corner-basket-grocer')).host.replace(/\./g, '\\.')));
  await page.screenshot({ path: shots + '04-consent.png' });
  assert.equal(fakeCalls.filter((c) => c.site === 'Corner Basket Grocer').length, 0, 'nothing was sent before allowing');
  await card.locator('button[data-d=allow]').click();
  const second = page.locator('.ns-consent').nth(1);
  await second.waitFor({ timeout: 25000 });
  assert.match(await second.innerText(), /Metro Fresh Wholesale/);
  await second.locator('button[data-d=allow]').click();
  await page.waitForFunction(() => /Corner Basket says/.test(document.querySelector('#ns-msgs').innerText), null, { timeout: 30000 });
  const metro = fakeCalls.find((c) => c.site === 'Metro Fresh Wholesale' && c.results.length);
  assert.ok(metro && /Tomatoes, 20 kg crate/.test(metro.results[0]), 'the wholesaler read its own live price list through its bridge');
  assert.match(metro.results[0], /"availability":"available"/);
});
await page.screenshot({ path: shots + '05-chain.png', fullPage: true });

await step('chat history is kept in the side panel', async () => {
  await page.waitForTimeout(1200);
  await openRail('history');
  const t = await page.textContent('#drawer-body');
  assert.match(t, /Dinner for six/);
  await page.locator('#drawer-body .list-btn').last().click();
  const tr = await page.textContent('#drawer-body .transcript'); assert.match(tr, /Assistant:/); assert.match(tr, /Can Corner Basket restock/);
  await page.screenshot({ path: shots + '06-history.png' });
});
await step('sign up creates a profile on this device and sets the buyer type', async () => {
  await openRail('account');
  await page.fill('#su-name', 'Ada'); await page.selectOption('#su-buyer', 'wholesaler'); await page.click('#drawer-body form button');
  await page.waitForSelector('#drawer-body :text("Signed in as Ada")');
  assert.equal(await page.locator('#drawer-body details.signup[open]').count(), 0, 'sign-up form is tucked away once signed in');
  assert.equal(await page.isChecked('input[name=buyer][value=wholesaler]'), true);
  await page.click('#drawer-body button:has-text("Log out")');
  await page.waitForSelector('#drawer-body :text("Log in")');
  await page.screenshot({ path: shots + '07-account.png' });
});
await step('currency setting changes shown prices and the seller message stays in dollars', async () => {
  await openRail('settings'); await page.selectOption('#s-cur', 'NGN'); await page.click('#s-save');
  await page.click('#drawer-close');
  await compare('home');
  assert.match(await page.textContent('#results'), /103,200/);
  await page.click('#results button:has-text("Prepare request for Corner Basket Grocer")');
  await page.waitForTimeout(800);
  if (await page.locator('#drawer[hidden]').count()) await openRail('requests');
  await page.waitForSelector('#drawer-body .req a.send', { timeout: 8000 });
  const href = decodeURIComponent(await page.locator('#drawer-body .req a.send').first().getAttribute('href'));
  assert.match(href, /\$58\.00/);
});
await step('Sell here creates a real stall with one button, and it joins the market', async () => {
  await openRail('sell');
  await page.fill('#sf-name', 'Hill Farm'); await page.selectOption('#sf-kind', 'farm');
  await page.fill('#sf-prices', 'Eggs 4.20 per dozen\nWhole milk 1.80 per litre\nCheddar 9.50 per kg');
  assert.match(await page.textContent('#sf-preview'), /3 items understood/);
  await page.click('#sf-go');
  assert.equal(await page.locator('#sf-loc:invalid').count(), 1, 'the stall or farm address is required');
  await page.fill('#sf-loc', '12 Market Road, Ikeja, Lagos, Nigeria');
  await page.click('#sf-go');
  assert.match(await page.textContent('#sf-err'), /WhatsApp number or an email/);
  await page.fill('#sf-wa', '+15550100');
  await page.click('#sf-go');
  await page.waitForSelector('.sf-done a.btnlink', { timeout: 60000 });
  const url = await page.getAttribute('.sf-done a.btnlink', 'href');
  const inv = await (await nfetch(url + 'inventory.json')).json();
  assert.equal(inv.items.length, 3); assert.equal(inv.sample, false); assert.equal(inv.seller.role, 'farm');
  const list = await (await nfetch(SHOP + 'sellers.json')).json();
  assert.ok(list.some((x) => x.name === 'Hill Farm' && x.sample === false));
  await page.screenshot({ path: shots + '11-sell.png' });
  await page.click('.sf-done button:has-text("Manage my stall")');
  await page.waitForSelector('#mg-items .mgitem', { timeout: 10000 });
  assert.equal(await page.locator('#mg-items .mgitem').count(), 3);
  await page.locator('#mg-items .mgitem').first().locator('.m-price').fill('4.50');
  await page.locator('#mg-items .mgitem').first().locator('.m-qty').fill('12');
  await page.locator('#mg-items .mgitem').nth(1).locator('.m-rm').check();
  await page.click('summary:has-text("Add more items")'); await page.fill('#mg-add', 'Butter 6.00 per kg');
  await page.click('#mg-save'); await page.waitForSelector('#mg-ok:has-text("Saved")', { timeout: 60000 });
  const inv2 = await (await nfetch(url + 'inventory.json')).json();
  assert.equal(inv2.items.length, 3); assert.equal(inv2.items[0].price, 4.5); assert.equal(inv2.items[0].qty, 12); assert.ok(inv2.items.some((i) => i.name === 'Butter'));
  assert.ok(!inv2.items.some((i) => /milk/i.test(i.name)));
  await page.screenshot({ path: shots + '13-manage.png' });
  await page.click('#drawer-body button:has-text("Back to my stalls")');
  assert.ok(await page.locator('.mystall:has-text("Hill Farm")').count()); assert.ok(await page.locator('button:has-text("Add another stall")').count());
  await page.click('button:has-text("Add another stall")'); assert.ok(await page.locator('#sf-name').count());
  const sp = await ctx.newPage(); await sp.goto(url); await sp.waitForSelector('table.items'); assert.match(await sp.innerText('h1'), /Hill Farm/); assert.doesNotMatch(await sp.innerText('h1'), /Sample/); await sp.close();
  await page.click('#drawer-close');
});
await step('a wholesaler cannot be created without a bulk minimum', async () => {
  await openRail('sell'); await page.fill('#sf-name', 'Bulk Co'); await page.fill('#sf-loc', '5 Dock Lane, Apapa, Lagos, Nigeria'); await page.selectOption('#sf-kind', 'wholesaler'); await page.fill('#sf-prices', 'Rice 30 per bag'); await page.fill('#sf-wa', '+15550100');
  await page.click('#sf-go'); assert.match(await page.textContent('#sf-err'), /bulk only/); await page.click('#drawer-close');
});
await step('rice is found: a bulk buyer gets a per-item price check, a household is steered by the bulk minimum', async () => {
  await page.check('input[name=buyer][value=shop]'); await page.fill('#want-input', '300 bags or 50kg bag of rice'); await page.click('#btn-compare');
  await page.waitForSelector('#results table.cmp', { timeout: 15000 });
  const t = await page.textContent('#results'); assert.match(t, /Price check: 300 bags rice/); assert.match(t, /Metro Fresh Wholesale/); assert.doesNotMatch(t, /No seller has/);
  await page.check('input[name=buyer][value=home]'); await page.fill('#want-input', '50 kg bag of rice'); await page.click('#btn-compare');
  await page.waitForSelector('#results table.cmp tr.best', { timeout: 15000 });
  const h = await page.textContent('#results'); assert.match(h, /Corner Basket Grocer/); assert.match(h, /Village Green Market/); assert.match(h, /Metro Fresh Wholesale: Wholesale, bulk only/);
});
await step('compare shows every seller side by side for each item, with the best marked', async () => {
  await page.fill('#want-input', '2 kg salmon, 1 dozen eggs'); await page.click('#btn-compare'); await page.waitForSelector('#results table.cmp');
  assert.ok((await page.locator('#results table.cmp').count()) >= 2); assert.ok((await page.locator('#results table.cmp tr.best').count()) >= 2);
  await page.screenshot({ path: shots + '12-compare.png', fullPage: true });
});
await step('a panel opens as a full page, and the close button returns to the market', async () => {
  await openRail('about');
  await page.waitForFunction(() => document.body.classList.contains('has-drawer'), null, { timeout: 3000 });
  assert.ok(await page.evaluate(() => document.querySelector('#drawer').getBoundingClientRect().width > window.innerWidth * 0.7));
  assert.equal(await page.getAttribute('#rail [data-section=market]', 'aria-pressed'), 'false');
  await page.click('#drawer-close');
  assert.ok(await page.evaluate(() => document.querySelector('#drawer').hidden));
});
await step('agent activity is shown by default and can be switched off', async () => {
  assert.equal(await page.locator('#agent-app .ns-devtoggle').isVisible(), true); assert.equal(await page.locator('#agent-app .ns-agents').isVisible(), true);
  await openRail('settings'); await page.uncheck('#s-tech'); await page.click('#drawer-close');
  assert.equal(await page.locator('#agent-app .ns-devtoggle').isVisible(), false); assert.equal(await page.locator('#agent-app .ns-agents').isVisible(), false);
  await openRail('settings'); await page.check('#s-tech'); await page.click('#drawer-close');
  assert.equal(await page.locator('#agent-app .ns-agents').isVisible(), true);
});
await step('a packaging-only request asks what is inside instead of failing', async () => {
  await page.fill('#want-input', '300 bags of 50kg bag'); await page.click('#btn-compare');
  assert.match(await page.textContent('#results'), /What is in the 300 bags\? Add the product/);
});
await step('the logo is in the header, the rail and the tab icon', async () => {
  assert.equal(await page.locator('h1 img.logo-mark').count(), 1); assert.equal(await page.locator('#rail .logo img').count(), 1);
  assert.equal(await page.getAttribute('link[rel=icon]', 'href'), 'logo-mark.svg');
});
await step('Market is highlighted on the page and demo tools are hidden from About', async () => {
  assert.equal(await page.getAttribute('#rail [data-section=market]', 'aria-pressed'), 'true');
});
await step('About shows how it works and the agent files, not demo controls', async () => {
  await openRail('about'); assert.equal(await page.locator('#demo-advance').count(), 0, 'no demo controls for ordinary visitors');
  assert.match(await page.textContent('#drawer-body'), /For other agent websites/);
  await page.screenshot({ path: shots + '08-about.png' });
});
await step('the Wanted board: an item nobody lists is kept anonymously and shown to sellers who could fill it', async () => {
  if (await page.locator('#drawer-close').isVisible()) await page.click('#drawer-close');
  await page.check('input[name=buyer][value=wholesaler]'); await page.fill('#want-input', '20 kg dragon fruit'); await page.click('#btn-compare');
  await page.waitForFunction(() => /No seller has: dragon fruit/.test(document.querySelector('#results').innerText), null, { timeout: 15000 });
  assert.match(await page.innerText('#results'), /anonymous note/);
  await page.waitForTimeout(800);
  const j = await (await nfetch(SHOP + 'api/wanted')).json();
  assert.ok(j.items.some((i) => i.query === 'dragon fruit' && i.buyer === 'wholesaler'), 'recorded');
  await openRail('sell');
  if (await page.locator('#sf-name').count()) await page.click('#drawer-body button:has-text("Back to my stalls")');
  await page.click('.mystall:has-text("Hill Farm") button:has-text("Manage")');
  await page.waitForSelector('#mg-wanted li', { timeout: 10000 });
  assert.match(await page.innerText('#mg-wanted'), /dragon fruit/);
  await page.click('#mg-wanted li button');
  assert.match(await page.inputValue('#mg-add'), /^Dragon Fruit $/);
  await page.click('#drawer-body button:has-text("Back to my stalls")');
  await page.click('#drawer-close');
});
await step('a seller adds product photos; buyers see them in the comparison; trust facts show; the market agent network includes the stall', async () => {
  await openRail('sell');
  if (await page.locator('#sf-name').count()) await page.click('#drawer-body button:has-text("Back to my stalls")');
  await page.click('.mystall:has-text("Hill Farm") button:has-text("Manage")');
  await page.waitForSelector('#mg-items .mgitem', { timeout: 10000 });
  const first = page.locator('#mg-items .mgitem').first();
  await first.locator('.ph-file').setInputFiles('/tmp/om-photo.jpg');
  await first.locator('.ph-row .thumb').first().waitFor({ timeout: 10000 });
  assert.match(await first.locator('.ph-msg').innerText(), /Photo added/);
  assert.equal(await first.locator('.ph-row .ph').count(), 1);
  const stallUrl = (await (await nfetch(SHOP + 'api/directory')).json()).sellers.find((x) => x.id === 'hill-farm').page;
  const inv = await (await nfetch(stallUrl + 'inventory.json')).json();
  const withPhoto = inv.items.find((i) => i.images && i.images.length); assert.ok(withPhoto, 'inventory lists the photo'); assert.match(withPhoto.images[0], /^img\/.+\.jpg$/);
  const img = await nfetch(stallUrl + withPhoto.images[0]); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg'); assert.ok((await img.arrayBuffer()).byteLength < 90 * 1024, 'the browser shrank it');
  await page.click('#drawer-body button:has-text("Back to my stalls")'); await page.click('#drawer-close');
  // the comparison shows the photo
  await page.check('input[name=buyer][value=home]'); await page.fill('#want-input', '1 dozen ' + withPhoto.name); await page.click('#btn-compare');
  await page.waitForSelector('#results table.cmp', { timeout: 15000 });
  assert.ok(await page.locator('#results table.cmp .thumb img').count() >= 1, 'a photo thumbnail is in the comparison');
  await page.locator('#results table.cmp .thumb').first().click(); await page.waitForSelector('#photo-dialog[open] img'); await page.keyboard.press('Escape');
  // trust facts on the stall card
  const nets = await (await nfetch(SHOP + 'open_market.network.json')).text(); assert.ok(nets.includes('hill_farm_stall'), 'Hill Farm is in the market agent network');
  const man = await (await nfetch(SHOP + 'agent-manifest.json')).json(); assert.ok(man.allowed_peers.includes(new URL(stallUrl).origin), 'its origin is an allowed peer');
  const dir = await (await nfetch(SHOP + 'api/directory')).json(); const row = dir.sellers.find((x) => x.id === 'hill-farm'); assert.ok(row && row.trust && row.trust.photos >= 1 && row.shared_tools.includes('check_availability'));
  const rep = await ctx.request.post(SHOP + 'api/stalls/hill-farm/report', { data: { reason: 'wrong_info' } }); assert.equal((await rep.json()).ok, true);
  const sellerMan = await (await nfetch(stallUrl + 'agent-manifest.json')).json(); assert.ok(sellerMan.actions.agentTools.includes('check_availability'));
});
await step('a stall owner can delete their stall, after typing its name, and it leaves the market', async () => {
  await openRail('sell');
  if (await page.locator('#sf-name').count()) await page.click('#drawer-body button:has-text("Back to my stalls")');
  await page.click('.mystall:has-text("Hill Farm") button:has-text("Manage")');
  await page.waitForSelector('#mg-items .mgitem', { timeout: 10000 });
  await page.click('details.danger summary');
  assert.equal(await page.locator('#dl-go').isDisabled(), true, 'delete is locked until the name is typed');
  await page.fill('#dl-name', 'Wrong name'); assert.equal(await page.locator('#dl-go').isDisabled(), true);
  await page.fill('#dl-name', 'hill farm'); assert.equal(await page.locator('#dl-go').isDisabled(), false);
  const url = new URL(await page.getAttribute('.mystall a, a.btnlink2', 'href').catch(() => SHOP)).origin;
  await page.click('#dl-go');
  await page.waitForSelector('#drawer-body :text("Deleted")', { timeout: 30000 });
  const list = await (await nfetch(SHOP + 'sellers.json')).json();
  assert.ok(!list.some((x) => x.name === 'Hill Farm'), 'gone from the market list');
  assert.equal(await page.locator('.mystall:has-text("Hill Farm")').count(), 0);
  await page.click('#drawer-close');
});
await step('other agent sites can call the market: its bridge shares list_sellers and compare_sellers (read only)', async () => {
  const bp = await ctx.newPage();
  await bp.goto(SHOP + 'bridge/agent-manifest.json');
  const out = await bp.evaluate(async () => {
    const m = await import('/bridge/bridge-actions.js'); const reg = {}; m.registerActions({ register: (d) => { reg[d.name] = d; } });
    const c = await reg.compare_sellers.execute({ wants: [{ query: 'tomatoes', qty: 3, unit: 'kg' }], buyer: 'home' });
    return { names: Object.keys(reg).sort(), effects: Object.values(reg).map((d) => d.effect), open: Object.values(reg).map((d) => String(d.callerOrigins)), orders: (c.orders || []).length };
  });
  await bp.close();
  assert.deepEqual(out.names, ['compare_sellers', 'list_sellers']);
  assert.ok(out.effects.every((e) => e === 'read'), 'read only');
  assert.ok(out.orders >= 1, 'compare returns real baskets');
});
await step('NANDA-style agent facts are published and say they are not registered', async () => {
  const f = await (await nfetch(SHOP + '.well-known/agent-facts')).json();
  assert.match(f.agent_name, /^urn:agent:openmarket:/); assert.ok(f.skills.length >= 2); assert.equal(f.signature, null);
  assert.match(JSON.stringify(f), /Not registered/i);
});
await step('keyboard and screen readers: skip link, dialog panel, Escape closes and returns focus', async () => {
  assert.equal(await page.locator('a.skip').count(), 1);
  assert.equal(await page.getAttribute('#drawer', 'role'), 'dialog');
  await page.focus('#rail button[data-section=about]'); await page.keyboard.press('Enter');
  await page.waitForSelector('#drawer:not([hidden])');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'drawer', null, { timeout: 3000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#drawer', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.section), 'about', 'focus returns to the button that opened it');
});
await step('no unexpected errors anywhere', async () => { assert.deepEqual(problems.filter((p) => !/Failed to load resource/.test(p)), []); });

// a seller page on its own, and a phone-width shopper
const seller = await ctx.newPage();
const sellerProblems = []; seller.on('pageerror', (e) => sellerProblems.push(e.message));
await seller.goto(SELLER('metro-fresh-wholesale'));
await seller.waitForSelector('table.items');
await step('a seller page shows freshness, a sample label, and its assistant', async () => {
  assert.match(await seller.innerText('h1'), /Metro Fresh Wholesale/); assert.match(await seller.innerText('h1'), /Sample seller/);
  assert.match(await seller.innerText('#stall-fresh'), /confirmed recently/);
  assert.equal(await seller.locator('text=Update today').count(), 0, 'visitors never see owner controls on a stall page');
  assert.equal(await seller.locator('[data-tab]').count(), 0);
  assert.deepEqual(sellerProblems, []);
});
await seller.screenshot({ path: shots + '09-seller.png', fullPage: true });
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true });
const mp = await phone.newPage(); await mp.goto(SHOP); await mp.waitForSelector('.tierbtn'); await mp.locator('.tierbtn').first().click(); await mp.waitForSelector('.seller');
await step('phone width: no sideways scrolling', async () => { assert.ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); });
await mp.screenshot({ path: shots + '10-phone.png', fullPage: true });

await browser.close();
console.log(failures ? '\n' + failures + ' check(s) failed.' : '\nAll browser checks passed.');
process.exit(failures ? 1 : 0);
