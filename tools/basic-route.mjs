// The free chat endpoint at /basic/v1 (OpenAI chat-completions style), so the site works with no visitor key.
// Default: the rules-based Basic assistant (shared/basic-model.js), which costs nothing.
// Optional: set OPEN_MARKET_LLM_UPSTREAM (for example https://api.groq.com/openai/v1), OPEN_MARKET_LLM_KEY and OPEN_MARKET_LLM_MODEL
// and the site owner's own key serves a real model instead, with a per-visitor allowance (OPEN_MARKET_LLM_PER_HOUR, default 40).
// The key stays on the server and is never sent to the browser.
import { basicCompletion } from '../shared/basic-model.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Cache-Control': 'no-store' };
const UP = process.env.OPEN_MARKET_LLM_UPSTREAM || '', UPKEY = process.env.OPEN_MARKET_LLM_KEY || '', UPMODEL = process.env.OPEN_MARKET_LLM_MODEL || '';
const PER_HOUR = Number(process.env.OPEN_MARKET_LLM_PER_HOUR || 40);
const seen = new Map();
const allow = (ip) => { const now = Date.now(); const a = (seen.get(ip) || []).filter((t) => now - t < 3600e3); if (a.length >= PER_HOUR) { seen.set(ip, a); return false; } a.push(now); seen.set(ip, a); return true; };
export const basicMode = () => (UP && UPKEY && UPMODEL ? 'upstream' : 'basic');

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
    if (!allow(ip)) { send(429, 'text/plain', 'The free assistant allowance for this hour is used up. Add your own key under the model settings to keep going, or try again later.'); return true; }
    try {
      const r = await fetch(UP.replace(/\/$/, '') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + UPKEY }, body: JSON.stringify({ ...body, model: UPMODEL }) });
      res.writeHead(r.status, { ...CORS, 'Content-Type': r.headers.get('content-type') || 'application/json' });
      if (!r.body) { res.end(); return true; }
      for await (const c of r.body) res.write(c);
      res.end(); return true;
    } catch (e) { send(502, 'text/plain', 'The assistant is not reachable right now.'); return true; }
  }
  const out = basicCompletion(body);
  if (out.sse) send(200, 'text/event-stream', out.sse); else send(200, 'application/json', JSON.stringify(out.json));
  return true;
}
