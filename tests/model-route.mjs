// The chat endpoint with a real model behind it (a pretend Groq): it answers, falls back to a second model, then to the built-in assistant.
import http from 'node:http';
import assert from 'node:assert/strict';

const calls = []; let mode = 'ok';
const up = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c; const b = JSON.parse(raw); calls.push({ model: b.model, auth: req.headers.authorization });
  const fail = mode === 'busy' || (mode === 'first-busy' && b.model === 'big-model');
  if (fail) { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('{"error":"rate limit"}'); }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'from ' + b.model }, index: 0 }] }) + '\n\ndata: [DONE]\n\n');
});
await new Promise((r) => up.listen(0, '127.0.0.1', r));
process.env.OPEN_MARKET_LLM_UPSTREAM = 'http://127.0.0.1:' + up.address().port + '/v1';
process.env.OPEN_MARKET_LLM_KEY = 'test-key-not-real'; process.env.OPEN_MARKET_LLM_MODEL = 'big-model'; process.env.OPEN_MARKET_LLM_FALLBACK_MODEL = 'small-model'; process.env.OPEN_MARKET_LLM_PER_HOUR = '3';
const { basicRoute, basicMode, assistantStats } = await import('../tools/basic-route.mjs');
const app = http.createServer(async (req, res) => { if (!(await basicRoute(req, res, req.url))) { res.writeHead(404); res.end(); } });
await new Promise((r) => app.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.address().port;
const ask = async (text = 'Dinner for six: 2 kg salmon and 3 kg tomatoes') => { const r = await fetch(base + '/basic/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: text }], tools: [] }) }); return { status: r.status, who: r.headers.get('x-open-market-assistant'), text: await r.text() }; };
let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('  pass  ' + name); } catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message); } };

await step('a real model is used when the owner set one up, and the key never reaches the visitor', async () => {
  assert.equal(basicMode(), 'upstream'); mode = 'ok';
  const r = await ask(); assert.equal(r.who, 'model'); assert.match(r.text, /from big-model/); assert.ok(!r.text.includes('test-key-not-real'));
  assert.equal(calls.at(-1).auth, 'Bearer test-key-not-real', 'the key is sent to the provider only');
});
await step('when the first model is over its free limit the second model answers', async () => {
  mode = 'first-busy'; const r = await ask(); assert.equal(r.who, 'fallback-model'); assert.match(r.text, /from small-model/);
});
await step('when both are down the built-in assistant still answers', async () => {
  mode = 'busy'; const r = await ask('Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes'); // 3 per hour were allowed; the 3rd request counts
  assert.equal(r.status, 200); assert.equal(r.who, 'basic');
});
await step('a visitor past the hourly allowance gets the built-in assistant, not an error', async () => {
  mode = 'ok'; const before = calls.length; const r = await ask(); assert.equal(r.status, 200); assert.equal(r.who, 'basic'); assert.equal(calls.length, before, 'the provider was not called');
  assert.ok(assistantStats().basic_over_allowance >= 1);
});
up.close(); app.close(); if (failed) { console.log(failed + ' check(s) failed.'); process.exit(1); } console.log('All model-route checks passed.'); process.exit(0);
