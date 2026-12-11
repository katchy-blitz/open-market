// Generates every sample site from the shared code and the official Cognizant kit, then runs the kit's own
// network builder on each one (it writes the .network.json, the action bridge and the discovery files, and checks them).
// Run:  node tools/build.mjs
import { mkdirSync, writeFileSync, copyFileSync, readdirSync, readFileSync, rmSync, cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { addKit, buildNetwork, writeSellerSite } from './seller-site.mjs';
import { STALLS, DEMO_NOW } from './sample-stalls.mjs';
import { loadDeploy, sellerUrl, shopperUrl } from './hosts.mjs';
import { cleanup } from './cleanup-old-files.mjs';
await cleanup(true);

const deploy = loadDeploy();

execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'sync-rules.mjs')]);
// Loaded after the sync above, so the newest official wording is always used.
const { underscored, toolNameFor } = await import('../shared/stall-kit.js');
const { GROUNDING_RULES, PARTNER_RULES, CRUSE_RULES } = await import('../shared/rules.generated.js?v=' + Date.now());

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(root, 'shared');
const kit = join(root, 'vendor/agentify-website');
const site = (d) => join(root, 'sites', d);
const put = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); };

const baseOf = (st) => sellerUrl(st.slug, deploy);
const networkOf = (st) => baseOf(st) + underscored(st.slug) + '_stall';
const bySlug = Object.fromEntries(STALLS.map((s) => [s.slug, s]));

// Remove sample seller folders from older versions
for (const d of readdirSync(join(root, 'sites'))) if (d.startsWith('stall-') && !STALLS.some((s) => s.dir === d)) rmSync(join(root, 'sites', d), { recursive: true, force: true });

const log = [];
// ---- sample sellers ----
for (const s of STALLS) {
  const dir = site(s.dir);
  const spec = { ...s.spec, base: baseOf(s), suppliers: (s.suppliers || []).map((slug) => ({ name: bySlug[slug].spec.name, network_url: networkOf(bySlug[slug]), page: baseOf(bySlug[slug]) })) };
  const inv0 = s.items.map((i) => ({ ...i }));
  const res = await writeSellerSite({ dir, spec, items: inv0, now: Date.parse(s.checkin), demo_now: DEMO_NOW });
  // keep the check-in time chosen for the sample
  const invPath = join(dir, 'inventory.json'); const inv = JSON.parse(readFileSync(invPath, 'utf8')); inv.last_checkin_at = s.checkin; writeFileSync(invPath, JSON.stringify(inv, null, 2));
  log.push(s.dir + ': ' + res);
}

// ---- the shopper ----
{
  const dir = site('shopper');
  const sellers = STALLS.map((s) => ({ id: s.slug, name: s.spec.name, role: s.spec.role, base: baseOf(s), sample: true, network: networkOf(s) }));
  put(join(dir, 'sellers.json'), JSON.stringify(sellers, null, 2));
  const grounding = GROUNDING_RULES.replace(/TODO: list what this site cannot do[^\r\n]*/, 'Open Market keeps the supply chain: households buy from retailers, or from a wholesaler only above its bulk minimum; shops buy from wholesalers; wholesalers buy from farms and fisheries; farms buy inputs from suppliers. Never suggest buying around it. It cannot take payment, deliver or place an order: a request is a message the buyer sends to the seller, who confirms by replying.').replace(/website_<read_action>/g, 'website_list_sellers');
  const partner = PARTNER_RULES.replace(/website_<read_action>/g, 'website_list_sellers');
  const tools = sellers.map((s) => s.network);
  const how = [
    '- To find who sells what or to price a shopping list, call website_compare_sellers with each item, amount and unit the buyer gave. Report what it says about freshness: only items marked available are firm. If a seller was skipped because of a minimum, say it sells in bulk only.',
    '- To prepare an order, call website_prepare_order for one seller. Tell the buyer to press the send button under "Your requests" on the page.',
    '- Ask a seller\'s own assistant only what a price list cannot answer, such as delivery terms or where it sources its stock: ' + sellers.map((s) => toolNameFor(s.network)).join(', ') + '.',
  ];
  const net = {
    metadata: {
      description: 'Open Market compares farms, fisheries, suppliers, wholesalers and retailers for you, checks how fresh each price is, and prepares order requests.',
      sample_queries: ['Dinner for six: 2 kg salmon, 1 dozen eggs and 3 kg tomatoes', 'I run a shop and need 200 kg of tomatoes and 50 kg of potatoes', 'I need 30 bags of fertilizer and 40 bags of layer feed for my farm', 'Does Metro Fresh Wholesale deliver to shops?'],
    },
    llm_config: { model_name: 'alibaba/qwen3.8-flash' }, max_steps: 12, cruse: { version: 1 },
    link_labels: Object.fromEntries(sellers.map((s) => [s.network, s.name])),
    commondefs: { replacement_strings: { site_name: 'Open Market', grounding_rules: grounding, partner_rules: partner, cruse_rules: CRUSE_RULES } },
    tools: [{
      name: 'market_concierge',
      function: { description: 'Finds the best seller for a shopping list across the market, prepares order requests, and answers questions about the sellers.', parameters: { type: 'object', properties: { request: { type: 'string', description: 'The request in plain language.' } }, required: ['request'] } },
      instructions: 'You are the assistant on the Open Market website, a market of farms, fisheries, farm-supply sellers, wholesalers and retailers that each run their own site. You help households, shops and kitchens, and farms find who has what, compare, and prepare order requests.\n{grounding_rules}\nHow to work:\n' + how.join('\n') + '\n{partner_rules}\n{cruse_rules}\n',
      tools,
    }],
  };
  put(join(dir, 'open_market.hocon'), '# Open Market assistant. Source of open_market.network.json (JSON is valid in the runtime\'s HOCON subset).\n' + JSON.stringify(net, null, 2) + '\n');
  const manifest = {
    brand: 'Open Market Assistant',
    networks: [{ name: 'open_market', front_man: 'market_concierge', hocon: './open_market.network.json', description: net.metadata.description, tags: ['agentified-website', 'open-market', 'marketplace'], sample_queries: net.metadata.sample_queries }],
    llm_router: { base_url: shopperUrl(deploy) + 'basic/v1', mock: false, publisher_funded: true, byok_router: 'https://api.otari.ai/api/v1' },
    allowed_peers: [...new Set(sellers.map((s) => new URL(s.network).origin))],
    peer_policy: { mode: 'closed', deny_origins: [], note: 'Calls only the seller sites in allowed_peers, after the visitor agrees, plus page-local actions.' },
    agent_mcp: { protocol: 'nsdeploy-agent-mcp/v1', network: 'open_market', front_man: 'market_concierge', available: false, reason: 'This is a static bundle; a public MCP facade requires an application host.' },
    theme: { primary: '#1c6b3c' },
    linking: { protocol: 'nsdeploy-link/v1', exports: [{ network: 'open_market', front_man: 'market_concierge', aliases: ['open_market', 'market_concierge'], url: 'open_market' }], imports: [], link_updates: { mode: 'browser-local' } },
    deployment: { mode: 'static', self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: './site-actions.js', bridge: './bridge/action-bridge.html', agentTools: ['list_sellers', 'compare_sellers', 'prepare_order'] },
  };
  put(join(dir, 'agent-manifest.json'), JSON.stringify(manifest, null, 2));
  put(join(dir, 'links.json'), JSON.stringify({ version: 1, networks: { open_market: {} } }, null, 2));
  const { makeAgentFacts, MARKET_SKILLS } = await import('../shared/agent-facts.js');
  put(join(dir, '.well-known/agent-facts'), JSON.stringify(makeAgentFacts({ slug: 'market', name: 'Open Market', description: net.metadata.description, base: shopperUrl(deploy), network: 'open_market', skills: MARKET_SKILLS, kind: 'market' }), null, 2));
  for (const f of ['freshness.js', 'prefs.js', 'market-core.js', 'wants.js', 'theme.css', 'stall-kit.js', 'agent-facts.js', 'rules.generated.js']) copy(join(shared, f), join(dir, f));
  copy(join(shared, 'market-bridge-actions.js'), join(dir, 'bridge/bridge-actions.js'));
  addKit(dir);
  log.push('shopper: ' + buildNetwork(dir, 'open_market'));
}
console.log(log.join('\n'));
