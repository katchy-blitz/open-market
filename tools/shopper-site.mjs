// Writes the Open Market site (the shopper) from a list of sellers: its assistant's network, its manifest and its discovery files,
// then runs the official network builder and checker on it.
// tools/build.mjs calls it with the sample sellers. The server calls it again whenever a stall is created, deleted or restored,
// so sellers made with "Sell here" are part of the shopper's agent network too (each one is still behind the visitor's consent card).
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addKit, buildNetwork } from './seller-site.mjs';
import { shopperUrl } from './hosts.mjs';
import { toolNameFor } from '../shared/stall-kit.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(root, 'shared');
const put = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); };

// The assistant can call this many seller agents. Stalls beyond the limit are still compared (they are in sellers.json); they just cannot be asked directly.
export const MAX_PEERS = 30;

/** :param sellers: [{id, name, role, base, sample, network}]. Samples first, then stalls from Sell here. :returns: the checker's result. */
export async function buildShopper({ deploy, sellers, dir = join(root, 'sites/shopper'), staticSellers = true }) {
  const { GROUNDING_RULES, PARTNER_RULES, CRUSE_RULES } = await import('../shared/rules.generated.js');
  const { makeAgentFacts, MARKET_SKILLS } = await import('../shared/agent-facts.js');
  if (staticSellers) put(join(dir, 'sellers.json'), JSON.stringify(sellers, null, 2));
  const grounding = GROUNDING_RULES.replace(/TODO: list what this site cannot do[^\r\n]*/, 'Open Market keeps the supply chain: households buy from retailers, or from a wholesaler only above its bulk minimum; shops from wholesalers; wholesalers from farms and fisheries; farms from suppliers. It cannot take payment, deliver or place an order: a request is a message the buyer sends to the seller.').replace(/website_<read_action>/g, 'website_list_sellers');
  const partner = PARTNER_RULES.replace(/website_<read_action>/g, 'website_list_sellers');
  const how = [
    '- To price or compare a list, call website_compare_sellers with each item, amount and unit. Only items marked available are firm.',
    '- Given an occasion or a business instead of a list ("150 meals next Saturday"), pick a sensible ingredient list yourself, state your portions in one line, then call website_compare_sellers (12 items at most). Say who covers each item and what nobody lists. Sellers take no delivery dates: the buyer agrees one with the seller.',
    '- To prepare an order, call website_prepare_order for one seller. Tell the buyer to press send under "Your requests" after checking the seller.',
    '- For quantity, delivery or sourcing questions, ask that seller\'s tool (it checks its stock, then its suppliers): NAMES.',
  ];
  const fixed = { site_name: 'Open Market', grounding_rules: grounding, partner_rules: partner, cruse_rules: CRUSE_RULES };
  const body = (names) => 'You are the assistant on the Open Market website: farms, fisheries, farm suppliers, wholesalers and retailers, each with its own site. You help buyers find who has what, compare, and prepare order requests.\n{grounding_rules}\nHow to work:\n' + how.join('\n').replace('NAMES', names) + '\n{partner_rules}\n{cruse_rules}\n';
  const expanded = (t) => t.replace(/\{(\w+)\}/g, (m, k) => fixed[k] ?? m).length;
  // Every seller agent the assistant can call has to be named in its instructions, and the instructions have a size budget.
  // Samples come first, then the newest stalls, as many as fit in the text. All of them are callable tools; the others are named in the tool list only.
  const peers = sellers.slice(0, MAX_PEERS);
  const listed = [];
  for (const s of peers) { if (listed.length >= 8 && expanded(body([...listed, s].map((x) => toolNameFor(x.network)).join(', '))) > 4990) break; listed.push(s); }
  const net = {
    metadata: {
      description: 'Open Market compares farms, fisheries, suppliers, wholesalers and retailers for you, checks how fresh each price is, and prepares order requests.',
      sample_queries: ['I run a restaurant and need ingredients for 150 meals next Saturday. Which suppliers can meet it?', 'Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes', 'I need 30 bags of fertilizer and 40 bags of layer feed for my farm', 'Can Metro Fresh Wholesale supply 100 kg of tomatoes?'],
    },
    llm_config: { model_name: 'alibaba/qwen3.8-flash' }, max_steps: 12, cruse: { version: 1 },
    link_labels: Object.fromEntries(peers.map((s) => [s.network, s.name])),
    commondefs: { replacement_strings: fixed },
    tools: [{
      name: 'market_concierge',
      function: { description: 'Finds the best seller for a shopping list across the market, prepares order requests, and answers questions about the sellers.', parameters: { type: 'object', properties: { request: { type: 'string', description: 'The request in plain language.' } }, required: ['request'] } },
      instructions: body(listed.map((x) => toolNameFor(x.network)).join(', ')),
      tools: peers.map((s) => s.network),
    }],
  };
  put(join(dir, 'open_market.hocon'), '# Open Market assistant. Source of open_market.network.json (JSON is valid in the runtime\'s HOCON subset).\n' + JSON.stringify(net, null, 2) + '\n');
  const manifest = {
    brand: 'Open Market Assistant',
    networks: [{ name: 'open_market', front_man: 'market_concierge', hocon: './open_market.network.json', description: net.metadata.description, tags: ['agentified-website', 'open-market', 'marketplace'], sample_queries: net.metadata.sample_queries }],
    llm_router: { base_url: shopperUrl(deploy) + 'basic/v1', mock: false, publisher_funded: true, byok_router: 'https://api.otari.ai/api/v1' },
    allowed_peers: [...new Set(peers.map((s) => new URL(s.network).origin))],
    peer_policy: { mode: 'closed', deny_origins: [], note: 'Calls only the seller sites in allowed_peers, after the visitor agrees, plus page-local actions.' },
    agent_mcp: { protocol: 'nsdeploy-agent-mcp/v1', network: 'open_market', front_man: 'market_concierge', available: false, reason: 'This is a static bundle; a public MCP facade requires an application host.' },
    theme: { primary: '#1c6b3c' },
    linking: { protocol: 'nsdeploy-link/v1', exports: [{ network: 'open_market', front_man: 'market_concierge', aliases: ['open_market', 'market_concierge'], url: 'open_market' }], imports: [], link_updates: { mode: 'browser-local' } },
    deployment: { mode: 'static', self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: './site-actions.js', bridge: './bridge/action-bridge.html', agentTools: ['list_sellers', 'compare_sellers', 'prepare_order'] },
  };
  put(join(dir, 'agent-manifest.json'), JSON.stringify(manifest, null, 2));
  put(join(dir, 'links.json'), JSON.stringify({ version: 1, networks: { open_market: {} } }, null, 2));
  put(join(dir, '.well-known/agent-facts'), JSON.stringify(makeAgentFacts({ slug: 'market', name: 'Open Market', description: net.metadata.description, base: shopperUrl(deploy), network: 'open_market', skills: MARKET_SKILLS, kind: 'market' }), null, 2));
  for (const f of ['freshness.js', 'prefs.js', 'market-core.js', 'wants.js', 'theme.css', 'stall-kit.js', 'agent-facts.js', 'rules.generated.js']) copy(join(shared, f), join(dir, f));
  copy(join(shared, 'market-bridge-actions.js'), join(dir, 'bridge/bridge-actions.js'));
  addKit(dir);
  return { result: buildNetwork(dir, 'open_market'), peers: peers.length, listed: listed.length, size: expanded(net.tools[0].instructions) };
}
