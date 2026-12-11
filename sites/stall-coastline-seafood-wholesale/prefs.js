// Visitor preferences: display currency, exchange rate, and how order requests are sent.
const KEY = 'openmarket.prefs.v1';
const mem = {};

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'NGN', 'KES', 'GHS', 'ZAR', 'INR', 'BRL', 'MXN', 'CAD', 'AUD', 'JPY', 'CNY', 'AED'];
export const CHANNELS = { whatsapp: 'WhatsApp', email: 'Email', sms: 'Text message' };
export const DEFAULT_PREFS = { currency: 'USD', channel: 'whatsapp' };

const RATES_KEY = 'openmarket.rates.v1';
const RATES_URL = 'https://open.er-api.com/v6/latest/USD';
const RATES_MAX_AGE = 12 * 3600 * 1000;

/** Exchange rates last fetched: { at, updated, rates: {USD: 1, NGN: ...}, source } or null. */
export function loadRates() {
  try { const raw = globalThis.localStorage && globalThis.localStorage.getItem(RATES_KEY); if (raw) { const r = JSON.parse(raw); if (r && r.rates && r.rates.USD === 1) return r; } } catch { /* ignore */ }
  if (mem[RATES_KEY]) return JSON.parse(mem[RATES_KEY]);
  return null;
}

/** Make sure today's rates are on hand. Fetches when missing or older than 12 hours; keeps the old ones if the fetch fails. */
export async function ensureRates({ force = false, fetchImpl = globalThis.fetch } = {}) {
  const have = loadRates();
  if (have && !force && Date.now() - have.at < RATES_MAX_AGE) return have;
  try {
    const r = await fetchImpl(RATES_URL, { cache: 'no-store', credentials: 'omit' });
    const j = await r.json();
    if (j && j.result === 'success' && j.rates && j.rates.USD === 1) {
      const fresh = { at: Date.now(), updated: j.time_last_update_utc || '', source: 'open.er-api.com', rates: j.rates };
      mem[RATES_KEY] = JSON.stringify(fresh);
      try { globalThis.localStorage && globalThis.localStorage.setItem(RATES_KEY, mem[RATES_KEY]); } catch { /* ignore */ }
      return fresh;
    }
  } catch { /* offline or blocked: fall through */ }
  return have;
}

/** Convert between currencies using rates quoted per 1 USD. Returns null when a rate is missing. */
export function convert(amount, from, to, rates) {
  if (from === to) return amount;
  if (!rates || !(rates[from] > 0) || !(rates[to] > 0)) return null;
  return (amount / rates[from]) * rates[to];
}

export function loadPrefs() {
  let p = null;
  try { const raw = globalThis.localStorage && globalThis.localStorage.getItem(KEY); if (raw) p = JSON.parse(raw); } catch { /* ignore */ }
  if (!p && mem[KEY]) p = JSON.parse(mem[KEY]);
  const r = loadRates();
  return { ...DEFAULT_PREFS, ...(p || {}), rates: r ? r.rates : null };
}
export function savePrefs(p) {
  const clean = { currency: CURRENCIES.includes(p.currency) ? p.currency : 'USD', channel: CHANNELS[p.channel] ? p.channel : 'whatsapp' };
  mem[KEY] = JSON.stringify(clean);
  try { globalThis.localStorage && globalThis.localStorage.setItem(KEY, mem[KEY]); } catch { /* ignore */ }
  return clean;
}

function fmt(amount, cur) {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur, maximumFractionDigits: Math.abs(amount) >= 1000 || cur === 'JPY' ? 0 : 2 }).format(amount); }
  catch { return cur + ' ' + amount.toFixed(2); }
}

// Prices are shown in the visitor's currency using automatically fetched rates. If no rate is available the seller's own
// currency is shown, so a price is never converted with a made-up number.
export function formatMoney(amount, sellerCurrency = 'USD', prefs = DEFAULT_PREFS) {
  const n = Number(amount) || 0;
  if (prefs && prefs.currency && prefs.currency !== sellerCurrency) {
    const c = prefs.rates ? convert(n, sellerCurrency, prefs.currency, prefs.rates) : (sellerCurrency === 'USD' && prefs.rate > 0 ? n * prefs.rate : null);
    if (c !== null) return fmt(c, prefs.currency);
  }
  return fmt(n, sellerCurrency);
}
