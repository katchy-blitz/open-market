// The free "Basic assistant": a small rules-based stand-in for a language model.
// It speaks the OpenAI chat-completions protocol, so the official runtime treats it like any model.
// It does not write free text. It reads the shopping list, calls the market's own tools and reports their results.
// Real language models (the visitor's own key, or the site owner's upstream key) do everything it cannot.
import { parseWants } from './wants.js';

const toolNames = (tools) => (tools || []).map((t) => t && t.function && t.function.name).filter(Boolean);
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text || '').join(' ') : JSON.stringify(c || ''));
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const money = (r) => (r && (r.line_total_text || r.total_text)) || '';
const slugOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const unwrap = (v) => (v && typeof v === 'object' && v.result && typeof v.result === 'object' ? v.result : v);
const flagsOf = (l) => [l.availability && l.availability !== 'available' ? 'stock ' + String(l.availability).replace(/_/g, ' ') : '', l.price_status && l.price_status !== 'current' ? 'price may have changed' : '', l.note || ''].filter(Boolean).join(', ');

function summariseCompare(res) {
  res = unwrap(res);
  if (!res || typeof res !== 'object') return null;
  if (res.ok === false) return res.reason || 'The comparison could not be done.';
  if (!Array.isArray(res.orders)) return null;
  const out = [];
  for (const o of res.orders) {
    out.push((o.sample ? '[Sample] ' : '') + o.seller + ' (' + String(o.kind || '').replace(/_/g, ' ') + '), total ' + (o.total_text || '') + ':');
    for (const l of o.lines || []) out.push('  - ' + l.qty + ' ' + (l.unit || '') + ' ' + l.item + ' at ' + l.unit_price_text + ' = ' + l.line_total_text + (flagsOf(l) ? ' (' + flagsOf(l) + ')' : ''));
  }
  if (res.grand_total_text && res.orders.length > 1) out.push('All together: ' + res.grand_total_text);
  for (const it of res.by_item || []) if (!(it.options || []).length) out.push('Nobody in the market lists ' + it.want + ' for you right now' + ((it.not_offered || [])[0] ? ' (' + it.not_offered[0].seller + ': ' + it.not_offered[0].reason + ')' : '') + '.');
  if (!out.length) return 'I found nothing for that list. Try other item names.';
  return out.join('\n') + '\nBefore you pay any seller, check they are genuine: look at their address, ask for photos or a call, and prefer paying on delivery.\nOpen "Your requests" on the page to turn a basket into an order request.';
}

function summarisePrices(raw) {
  const r = unwrap(parse(raw));
  if (!r || !Array.isArray(r.items)) return String(raw).slice(0, 600);
  if (!r.items.length) return r.note || 'Nothing matching that is on the price list.';
  const cur = r.currency || 'USD';
  const lines = r.items.slice(0, 6).map((i) => {
    const flag = flagsOf(i);
    return '- ' + i.name + ': ' + cur + ' ' + i.price + (i.unit ? ' per ' + i.unit : '') + (i.min_order > 1 ? ', minimum ' + i.min_order : '') + (flag ? ' (' + flag + ')' : ' (in stock, confirmed ' + (i.stock_confirmed || 'recently') + ')');
  });
  const s = r.seller || {};
  if (s.delivery) lines.push('Delivery: ' + s.delivery);
  return lines.join('\n');
}

/** :returns: {content} or {tool: {name, args}} for the next step of the conversation. */
export function basicStep(messages, tools) {
  const names = toolNames(tools);
  const sys = text((messages.find((m) => m.role === 'system') || {}).content);
  const site = (/assistant on the (.+?) website/.exec(sys) || [])[1] || '';
  const ui = messages.map((m) => m.role).lastIndexOf('user');
  const user = ui >= 0 ? text(messages[ui].content).trim() : '';
  const results = messages.slice(ui + 1).filter((m) => m.role === 'tool').map((m) => text(m.content));
  const n = results.length;
  const has = (t) => names.includes(t);
  const tail = ' (This is the free basic assistant. Add your own key under the model settings for a full AI model.)';

  if (/^open market$/i.test(site) || has('website_compare_sellers')) {
    if (n === 0) {
      // A question that names one seller goes to that seller's own agent.
      const sellerTool = names.find((t) => /_stall$/.test(t) && user.toLowerCase().replace(/[^a-z0-9]+/g, '_').includes(t.replace(/_stall$/, '')));
      if (sellerTool) return { tool: { name: sellerTool, args: { request: user } } };
      const wants = parseWants(user).filter((w) => !w.needs_product);
      if (has('website_compare_sellers') && wants.length) return { tool: { name: 'website_compare_sellers', args: { wants: wants.map((w) => ({ query: w.query, qty: w.qty, ...(w.unit ? { unit: w.unit } : {}) })) } } };
      return { content: 'I can compare sellers for a shopping list. Try: "2 kg salmon, 1 dozen eggs and 3 kg tomatoes", or name a seller and ask your question.' + tail };
    }
    const last = results[n - 1];
    return { content: (summariseCompare(parse(last)) || String(last).slice(0, 900)) + tail };
  }

  // A seller's own agent: read its price list, then report what it found.
  if (has('website_get_price_list')) {
    if (n === 0) {
      const w = parseWants(user)[0];
      const args = {}; if (w && w.query) { args.query = w.query; if (w.qty) args.qty = w.qty; } else args.query = user.slice(0, 200);
      return { tool: { name: 'website_get_price_list', args } };
    }
    return { content: site + ' says:\n' + summarisePrices(results[n - 1]) };
  }
  return { content: 'I am the free basic assistant. I can read shopping lists and report what sellers list. Add your own key for open questions.' };
}

const id = () => 'basic-' + Math.random().toString(36).slice(2, 10);

/** Runs one chat-completions request and returns the Server-Sent Events body (stream) or the JSON body. */
export function basicCompletion(body) {
  const step = basicStep(body.messages || [], body.tools || []);
  const model = 'open-market-basic';
  if (!body.stream) {
    const message = step.tool ? { role: 'assistant', content: null, tool_calls: [{ id: id(), type: 'function', function: { name: step.tool.name, arguments: JSON.stringify(step.tool.args) } }] } : { role: 'assistant', content: step.content };
    return { json: { id: id(), object: 'chat.completion', model, choices: [{ index: 0, message, finish_reason: step.tool ? 'tool_calls' : 'stop' }] } };
  }
  const chunk = (delta, finish) => 'data: ' + JSON.stringify({ id: 'c', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason: finish || null }] }) + '\n\n';
  const parts = step.tool
    ? [chunk({ role: 'assistant', tool_calls: [{ index: 0, id: id(), type: 'function', function: { name: step.tool.name, arguments: JSON.stringify(step.tool.args) } }] }), chunk({}, 'tool_calls')]
    : [chunk({ role: 'assistant', content: step.content }), chunk({}, 'stop')];
  return { sse: parts.join('') + 'data: [DONE]\n\n' };
}
