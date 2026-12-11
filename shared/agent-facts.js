// A self-published description of an agent, shaped after MIT NANDA's "AgentFacts" (see the NANDA Index paper, arXiv 2507.14263).
// It is plain, public metadata served at /.well-known/agent-facts. It is not signed and not registered anywhere:
// the NANDA Index has no public registration API yet. Nothing else in Open Market reads this file, so it cannot
// break a site; it only lets a NANDA-style index or crawler discover what the agent is and how to call it.
export function makeAgentFacts({ slug, name, description, base, network, skills, kind = 'seller' }) {
  const host = base ? new URL(base).host : slug;
  return {
    id: 'urn:openmarket:' + host,
    agent_name: 'urn:agent:openmarket:' + slug,
    label: name,
    description,
    version: '1.0.0',
    documentationUrl: base || undefined,
    jurisdiction: undefined,
    provider: { name: 'Open Market', url: base || undefined },
    endpoints: base ? { static: [base + network + '.network.json', base + 'agent-manifest.json'], adaptive_resolver: null } : { static: [], adaptive_resolver: null },
    capabilities: { modalities: ['text'], streaming: true, batch: false, authentication: { methods: ['none'], requiredScopes: [] } },
    skills: skills.map((s) => ({ id: s.id, description: s.description, inputModes: ['text'], outputModes: ['text', 'application/json'] })),
    runtime: { type: 'open-agentic-web', note: 'The agent network is a published .network.json that runs in the visitor\'s browser on the visitor\'s own model key.' },
    certification: null, evaluations: null, telemetry: { enabled: false },
    signature: null, ttl: 3600,
    notes: 'Self-published and unsigned. Not registered in the NANDA Index.',
    kind,
  };
}
export const STALL_SKILLS = [
  { id: 'get_price_list', description: 'Read this seller\'s live price list with how fresh each price and stock count is.' },
  { id: 'ask_seller', description: 'Ask this seller\'s assistant about prices, stock, minimum orders, delivery and hours.' },
];
export const MARKET_SKILLS = [
  { id: 'list_sellers', description: 'List the sellers in the market and how fresh their stock is.' },
  { id: 'compare_sellers', description: 'Compare sellers for a shopping list, respecting the supply chain (retail, wholesale, bulk minimums).' },
  { id: 'prepare_order', description: 'Prepare an order request for one seller. The buyer sends it; the seller confirms by replying.' },
];
