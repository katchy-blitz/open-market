// Builds a complete seller site (manifest, network, inventory, links) from a plain price list.
import { cleanText, DEFAULT_FRESHNESS } from './freshness.js';
import { makeAgentFacts, STALL_SKILLS } from './agent-facts.js';
import { GROUNDING_RULES, PARTNER_RULES, CRUSE_RULES } from './rules.generated.js';

export const slugify = (s) => cleanText(s, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';

export const ROLES = {
  farm: 'Farm',
  fishery: 'Fishery',
  input_supplier: 'Farm supplies',
  wholesaler: 'Wholesaler',
  retailer: 'Retailer',
  other: 'Seller',
};

const UNITS = /^(kg|kilos?|g|lb|lbs|tons?|tonnes?|crates?|bags?|sacks?|dozen|doz|trays?|packs?|cases?|boxes|box|bunch|bunches|litres?|liters?|l|each|piece|pieces|bottle|bottles|roll|rolls)$/i;

// "Tomatoes 2.50 per kg", "Eggs $4.20 / dozen", "Fertilizer 50kg bag: 38", "Basil 3"
export function parsePriceList(text) {
  const items = [];
  const used = new Set();
  const re = /^(.*?)[\s:=\-–—]*(?:[$€£₦]|USD|NGN|EUR|GBP|N)?\s*([0-9][0-9,]*(?:\.\d+)?)\s*(k)?\s*(?:\/|per\s+|a\s+)?\s*([a-zA-Z ]{0,15})?$/i;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*•\d.)]+\s+(?=[A-Za-z])/, '');
    if (!line) continue;
    const m = line.match(re);
    if (!m) continue;
    const name = cleanText(m[1].replace(/[\s:=\-–—]+$/, ''), 60);
    let price = parseFloat(m[2].replace(/,/g, ''));
    if (m[3]) price *= 1000;
    if (!name || !(price > 0)) continue;
    let id = slugify(name);
    let n = 2;
    while (used.has(id)) id = slugify(name) + '-' + n++;
    used.add(id);
    const u = cleanText(m[4] || '', 15);
    items.push({ id, name, price, unit: u && UNITS.test(u) ? u : u || undefined });
  }
  return items;
}

export const underscored = (slug) => slugify(slug).replace(/-/g, '_');

export function makeInventory({ slug, items, now, sample = false, demo_now, freshness, currency = 'USD', seller }) {
  const at = new Date(now).toISOString();
  const inv = {
    version: 2,
    stall_id: slug,
    currency,
    sample: !!sample,
    last_checkin_at: at,
    freshness: { ...DEFAULT_FRESHNESS, ...(freshness || {}) },
    seller: seller || undefined,
    items: items.map((it) => ({
      id: it.id, name: cleanText(it.name, 60), aliases: (it.aliases || []).map((a) => cleanText(a, 40)),
      category: it.category || 'produce', pack_size: it.pack_size || undefined,
      price: it.price, unit: it.unit || undefined,
      min_order: it.min_order || undefined, tiers: it.tiers && it.tiers.length ? it.tiers : undefined,
      harvested_at: it.harvested_at || undefined,
      images: Array.isArray(it.images) && it.images.length ? it.images.slice(0, 2) : undefined,
      in_stock: it.in_stock !== false, qty: typeof it.qty === 'number' ? it.qty : undefined,
      stock_checked_at: it.stock_checked_at || at, price_checked_at: it.price_checked_at || at,
    })),
  };
  if (sample && demo_now) inv.demo_now = demo_now;
  return inv;
}

const ROLE_KIND = {
  farm: 'farm', fishery: 'fishery', input_supplier: 'supplier of farm inputs', wholesaler: 'wholesaler', retailer: 'retailer', other: 'seller',
};

// What a seller's assistant must say it cannot do. The site's own code enforces everything else.
const SELLER_LIMITS = "This site cannot take payment, place an order or reserve stock: a buyer's order goes to the seller as a message and the seller confirms by replying. It cannot change prices or stock: only the seller does that, on this page.";

// The seller's network, as the object the browser runtime loads. `suppliers` are partner sites this seller can ask.
// Each supplier is {name, network_url}.
export function makeNetwork(spec) {
  const u = underscored(spec.slug);
  const front = u + '_front_desk';
  const suppliers = spec.suppliers || [];
  const grounding = GROUNDING_RULES.replace(/TODO: list what this site cannot do[^\r\n]*/, SELLER_LIMITS).replace(/website_<read_action>/g, 'website_get_price_list');
  const partner = PARTNER_RULES.replace(/website_<read_action>/g, 'website_get_price_list');
  const net = {
    metadata: {
      description: cleanText(spec.name, 60) + ' answers about what it sells, current prices, how fresh its stock is, minimum orders and delivery' + (spec.sample ? ' (sample seller)' : '') + '.',
      sample_queries: ['What do you have in stock right now, and what does it cost?', 'Is the stock list up to date?', 'What is the minimum order, and is there a bulk price?', 'Do you deliver?'],
    },
    llm_config: { model_name: 'alibaba/qwen3.8-flash' },
    max_steps: 12,
    cruse: { version: 1 },
  };
  if (suppliers.length) net.link_labels = Object.fromEntries(suppliers.map((s) => [s.network_url, s.name]));
  net.commondefs = { replacement_strings: { site_name: cleanText(spec.name, 60), grounding_rules: grounding, ...(suppliers.length ? { partner_rules: partner } : {}), cruse_rules: CRUSE_RULES } };
  const how = [
    '- For prices, stock, minimums, bulk breaks, delivery and hours, call website_get_price_list. Report availability exactly as it says, with when stock was last confirmed.',
    '- Asked if we can supply an amount of an item, call website_check_availability with the unit the buyer used. Say yes only if it says yes.' + (suppliers.length ? ' If it says partly, no or not confirmed, say so, then ask ' + suppliers.map((s) => s.name + ' (' + toolNameFor(s.network_url) + ')').join(' or ') + ' for the shortfall in one short sentence (item, amount). Report both answers, theirs as theirs. Ask them too about restocking or where our stock comes from.' : ' Otherwise report what it says.'),
  ];
  const instructions = 'You are the assistant on the {site_name} website, a ' + (ROLE_KIND[spec.role] || 'seller') + ' that sells ' + cleanText(spec.offers || 'goods', 120) + '. You help buyers and other agents see what is available and how fresh that information is.\n{grounding_rules}\nHow to work:\n' + how.join('\n') + '\n' + (suppliers.length ? '{partner_rules}\n' : '') + '{cruse_rules}\n';
  net.tools = [{
    name: front,
    function: {
      description: 'Answers questions about ' + cleanText(spec.name, 60) + ': what it sells, current prices, how fresh its stock is, minimum orders, delivery and hours.',
      parameters: { type: 'object', properties: { request: { type: 'string', description: 'The request in plain language.' } }, required: ['request'] },
    },
    instructions,
    tools: suppliers.map((s) => s.network_url),
  }];
  return net;
}

// The runtime names a partner tool from its URL's whole path, such as /metro_fresh_wholesale_stall.
export function toolNameFor(networkUrl) {
  return new URL(networkUrl).pathname.replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9_]+/g, '_');
}

const originOf = (u) => new URL(u).origin;

export function makeManifest(spec, freeRouter) {
  const u = underscored(spec.slug);
  const suppliers = spec.suppliers || [];
  const net = { name: u + '_stall', front_man: u + '_front_desk' };
  return {
    brand: cleanText(spec.name, 60) + ' Assistant',
    networks: [{ ...net, hocon: './' + net.name + '.network.json', description: cleanText(spec.description || spec.name, 200), tags: ['agentified-website', 'open-market', 'seller'], sample_queries: ['What do you have in stock right now, and what does it cost?', 'Is the stock list up to date?', 'What is the minimum order, and is there a bulk price?', 'Do you deliver?'] }],
    llm_router: freeRouter ? { base_url: freeRouter, mock: false, publisher_funded: true, byok_router: 'https://api.otari.ai/api/v1' } : { base_url: 'https://api.otari.ai/api/v1', mock: false, byok_router: 'https://api.otari.ai/api/v1' },
    allowed_peers: [...new Set(suppliers.map((s) => originOf(s.network_url)))],
    peer_policy: { mode: 'closed', deny_origins: [], note: suppliers.length ? 'Calls only the supplier sites in allowed_peers, after the visitor agrees, plus page-local actions.' : 'Local agents and page-local actions only.' },
    agent_mcp: { protocol: 'nsdeploy-agent-mcp/v1', network: net.name, front_man: net.front_man, available: false, reason: 'This is a static bundle; a public MCP facade requires an application host.' },
    theme: { primary: spec.color || '#1c6b3c' },
    linking: { protocol: 'nsdeploy-link/v1', exports: [{ network: net.name, front_man: net.front_man, aliases: [net.name, net.front_man], url: net.name }], imports: [], link_updates: { mode: 'browser-local' } },
    deployment: { mode: 'static', self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: './site-actions.js', bridge: './bridge/action-bridge.html', agentTools: ['get_price_list', 'check_availability'] },
  };
}

export function makeFiles(spec, items, opts = {}) {
  const u = underscored(spec.slug);
  const net = makeNetwork(spec);
  const seller = { name: cleanText(spec.name, 60), role: spec.role || 'other', role_label: ROLES[spec.role] || ROLES.other, description: cleanText(spec.description || '', 200), profile: spec.profile || {}, contact: spec.contact || {}, suppliers: (spec.suppliers || []).map((s) => ({ name: s.name, page: s.page })), manage_url: spec.manage_url || undefined };
  const inv = makeInventory({ slug: spec.slug, items, now: opts.now || Date.now(), sample: spec.sample, demo_now: opts.demo_now, freshness: spec.freshness, currency: spec.currency || 'USD', seller });
  return {
    'agent-manifest.json': JSON.stringify(makeManifest(spec, opts.free_router), null, 2),
    [u + '_stall.hocon']: '# ' + seller.name + ' assistant. Source of ' + u + '_stall.network.json (JSON is valid in the runtime\'s HOCON subset).\n' + JSON.stringify(net, null, 2) + '\n',
    'inventory.json': JSON.stringify(inv, null, 2),
    '.well-known/agent-facts': JSON.stringify(makeAgentFacts({ slug: spec.slug, name: seller.name, description: seller.description || seller.name, base: spec.base, network: u + '_stall', skills: STALL_SKILLS }), null, 2),
    'links.json': JSON.stringify({ version: 1, networks: { [u + '_stall']: {} } }, null, 2),
  };
}
