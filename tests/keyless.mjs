// Checks the free path: a first-time visitor with NO key and NO saved profile can use the assistant.
// Start the sites first: node tools/serve-all.mjs   Run: NODE_PATH=$(npm root -g) node tests/keyless.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { loadDeploy, shopperUrl } from '../tools/hosts.mjs';
const D = loadDeploy(); const SHOP = shopperUrl(D);
const browser = await chromium.launch(D.mode === 'public' ? { args: ['--host-resolver-rules=MAP ' + D.domain + ' 127.0.0.1,MAP *.' + D.domain + ' 127.0.0.1'] } : {});
const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 }, ignoreHTTPSErrors: true });
const page = await ctx.newPage(); const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
let fails = 0; const step = async (n, f) => { try { await f(); console.log('  pass  ' + n); } catch (e) { fails++; console.log('  FAIL  ' + n + '\n        ' + String(e.message).split('\n').slice(0, 4).join('\n        ')); } };
await page.goto(SHOP);
await page.waitForSelector('#ns-input', { timeout: 20000 });
await step('no key needed: shopping list gets a grounded answer', async () => {
  await page.fill('#ns-input', 'Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes'); await page.click('#ns-send');
  await page.waitForFunction(() => /Corner Basket Grocer.*total/.test(document.querySelector('#ns-msgs').innerText), null, { timeout: 25000 });
  const t = await page.innerText('#ns-msgs'); console.log('        ' + t.replace(/\n+/g, ' | ').slice(-700));
  assert.doesNotMatch(t, /key is required/i);
});
await step('a question to one seller asks for consent, then reads that seller\'s live price list', async () => {
  await page.fill('#ns-input', 'Ask Green Valley Farm about tomatoes'); await page.click('#ns-send');
  const card = page.locator('.ns-consent').first();
  await card.waitFor({ timeout: 25000 });
  assert.match(await card.innerText(), /Green Valley Farm/);
  await card.locator('button[data-d=allow]').click();
  await page.waitForFunction(() => /Green Valley Farm says:/.test(document.querySelector('#ns-msgs').innerText), null, { timeout: 30000 });
  const t = await page.innerText('#ns-msgs'); console.log('        ' + t.slice(t.lastIndexOf('Green Valley Farm says:')).replace(/\n+/g, ' | ').slice(0, 400));
  assert.match(t, /omato/);
});
console.log(problems.length ? 'page errors: ' + problems.join(' || ') : 'no page errors');
await browser.close(); process.exit(fails ? 1 : 0);
