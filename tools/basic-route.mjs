// The free chat endpoint at /basic/v1 (OpenAI chat-completions style), so the site works with no visitor key.
// Default: the rules-based Basic assistant (shared/basic-model.js), which costs nothing.
// Optional: set OPEN_MARKET_LLM_UPSTREAM (for example https://api.groq.com/openai/v1), OPEN_MARKET_LLM_KEY and OPEN_MARKET_LLM_MODEL
// and the site owner's own key serves a real model instead, with a per-visitor allowance (OPEN_MARKET_LLM_PER_HOUR, default 40).
// The key stays on the server and is never sent to the browser.
import { basicCompletion } from '../shared/basic-model.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Cache-Control': 'no-store' };
const UP = process.env.OPEN_MARKET_LLM_UPSTREAM || '', UPKEY = process.env.OPEN_MARKET_LLM_KEY || '', UPMODEL = process.env.OPEN_MARKET_LLM_MODEL || '';
// A second model to try when the first is busy or over its free limit (for example a smaller Groq model with its own allowance).
const UPMODEL2 = process.env.OPEN_MARKET_LLM_FALLBACK_MODEL || '';
const PER_HOUR = Number(process.env.OPEN_MARKET_LLM_PER_HOUR || 40);
const TIMEOUT_MS = Number(process.env.OPEN_MARKET_LLM_TIMEOUT_MS || 25000);
const seen = new Map();
const allow = (ip) => { const now = Date.now(); const a = (seen.get(ip) || []).filter((t) => now - t < 3600e3); if (a.length >= PER_HOUR) { seen.set(ip, a); return false; } a.push(now); seen.set(ip, a); return true; };
export const basicMode = () => (UP && UPKEY && UPMODEL ? 'upstream' : 'basic');
const stats = { model: 0, fallback_model: 0, basic_after_error: 0, basic_over_allowance: 0, last_error: '' };
export const assistantStats = () => ({ ...stats });

// One try at the real model. Returns the provider's response, or null when it cannot be used (busy, over its limit, refused, down).
async function tryModel(model, body) {
  try {
    const r = await fetch(UP.replace(/\/$/, '') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + UPKEY }, body: JSON.stringify({ ...body, model }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (r.ok) return r;
    stats.last_error = model + ' answered ' + r.status; try { await r.body?.cancel(); } catch { /* ignore */ }
    return null;
  } catch (e) { stats.last_error = model + ': ' + (e.name === 'TimeoutError' ? 'timed out' : e.message); return null; }
}

/** :returns: true when the request was handled here. */
export async function basicRoute(req, res, p) {
  if (!p.startsWith('/basic/v1')) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
  const send = (code, type, body) => { res.writeHead(code, { ...CORS, 'Content-Type': type }); res.end(body); };
  if (p === '/basic/v1/models' && req.method === 'GET') { send(200, 'application/json', JSON.stringify({ data: [{ id: basicMode() === 'upstream' ? UPMODEL : 'open-market-basic' }] })); return true; }
  if (p !== '/basic/v1/chat/completions' || req.method !== 'POST') { send(404, 'application/json', JSON.stringify({ error: 'Not found' })); return true; }
  let raw = ''; for await (const c of req) { raw += c; if (raw.length > 1500000) { send(413, 'text/plain', 'That request is too large for the free assistant.'); return true; } }
  let body; try { body = JSON.parse(raw); } catch { send(400, 'text/plain', 'The request could not be read.'); return true; }
  if (basicMode() === 'upstream') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
    if (!allow(ip)) stats.basic_over_allowance++;
    else {
      // The real model answers. If it is busy, over its free limit or down, a second model is tried, then the built-in assistant, so the chat never just fails.
      let r = await tryModel(UPMODEL, body), used = 'model';
      if (!r && UPMODEL2 && UPMODEL2 !== UPMODEL) { r = await tryModel(UPMODEL2, body); used = 'fallback_model'; }
      if (r) {
        stats[used]++;
        res.writeHead(200, { ...CORS, 'Content-Type': r.headers.get('content-type') || 'application/json', 'X-Open-Market-Assistant': used === 'model' ? 'model' : 'fallback-model' });
        if (!r.body) { res.end(); return true; }
        try { for await (const c of r.body) res.write(c); } catch { /* the provider dropped the stream: end what we have */ }
        res.end(); return true;
      }
      stats.basic_after_error++;
    }
  }
  const out = basicCompletion(body);
  const h = { ...CORS, 'X-Open-Market-Assistant': 'basic' };
  if (out.sse) { res.writeHead(200, { ...h, 'Content-Type': 'text/event-stream' }); res.end(out.sse); } else { res.writeHead(200, { ...h, 'Content-Type': 'application/json' }); res.end(JSON.stringify(out.json)); }
  return true;
}
