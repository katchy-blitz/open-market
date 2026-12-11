// Where each site lives. One server answers for every site and tells them apart by the host name:
//   public:  https://<your domain>/  is the market, https://<seller>.<your domain>/  is each seller
//   local:   http://127.0.0.1:8080/  is the market, http://localhost:8081/ ... each seller on its own port
// Every seller gets its own origin on purpose: the runtime keeps sites that call each other apart, shows the visitor a
// consent card before one site asks another, and reads a partner's live price list through that partner's own origin.
// Set the public domain in config/deploy.json  {"domain": "openmarket.example"}  or with OPEN_MARKET_DOMAIN.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function loadDeploy() {
  let c = {};
  try { c = JSON.parse(readFileSync(join(root, 'config', 'deploy.json'), 'utf8')); } catch { /* none: local mode */ }
  const domain = String(process.env.OPEN_MARKET_DOMAIN || c.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (domain) return { mode: 'public', scheme: process.env.OPEN_MARKET_SCHEME || c.scheme || 'https', domain, port: Number(process.env.PORT) || 8080 };
  return { mode: 'local', scheme: 'http', domain: 'localhost', port: Number(process.env.PORT) || 8080 };
}

// Local mode keeps one port per site, because the runtime only allows plain http between loopback addresses
// (localhost, 127.0.0.1). Public mode puts every site on https under one domain, told apart by host name.
export const SAMPLE_PORTS = { 'green-valley-farm': 8081, 'sunrise-orchard': 8082, 'blue-harbor-fish': 8083, 'agrisupply-coop': 8084, 'metro-fresh-wholesale': 8085, 'corner-basket-grocer': 8086, 'coastline-seafood-wholesale': 8087, 'village-green-market': 8088 };
export const FIRST_LIVE_PORT = 8101;

export const freeRouter = (d = loadDeploy()) => shopperUrl(d) + 'basic/v1';
export const shopperUrl = (d = loadDeploy()) => d.mode === 'public' ? `${d.scheme}://${d.domain}/` : `http://127.0.0.1:${d.port}/`;
export const sellerUrl = (slug, d = loadDeploy(), port) => d.mode === 'public' ? `${d.scheme}://${slug}.${d.domain}/` : `http://localhost:${port ?? SAMPLE_PORTS[slug]}/`;

/** The part of a Host header before any port. */
export const hostName = (h) => String(h || '').toLowerCase().replace(/:\d+$/, '');

/** Public mode only: which site a request is for: 'shopper', a seller slug, or null. */
export function siteFor(host, d = loadDeploy()) {
  const h = hostName(host);
  if (h === d.domain || h === 'www.' + d.domain) return 'shopper';
  return h.endsWith('.' + d.domain) ? h.slice(0, -(d.domain.length + 1)) || null : null;
}

/** Names a seller may not take, because they would shadow something else on the domain. */
export const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'ftp', 'static', 'assets', 'cdn', 'localhost', 'shopper', 'builder', 'market', 'openmarket', 'test', 'status', 'login', 'basic']);
