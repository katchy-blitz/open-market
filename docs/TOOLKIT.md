# Open Market toolkit: make any seller an agentic website

Open Market is built from small parts that other developers can reuse. You do not need the market to use them. With them, an ordinary seller (a farm, a shop, a wholesaler) becomes a website that other agents can read, ask and trust to be honest about stale data.

Everything here runs on Cognizant's official agentic-web runtime (`vendor/agentify-website/`, unchanged) and needs Node 22 or newer.

## What you get

| Part | File | What it does |
| --- | --- | --- |
| Seller generator | `tools/new-seller.mjs` | Price list in, a complete seller website out: page, `inventory.json`, agent network, manifest, action bridge, discovery files, official checker run. |
| Price-list parser | `shared/stall-kit.js` (`parsePriceList`) | Reads lines like `Eggs 4.20 per dozen` or `Fertilizer 50kg bag: 38`. |
| Seller builder | `shared/stall-kit.js` (`makeFiles`, `makeNetwork`, `makeManifest`) | The seller's agent: its instructions, its tools, the suppliers it can ask. |
| Freshness rules | `shared/freshness.js` | One definition of "available", "not confirmed recently" and "price may have changed", used everywhere. |
| Price list for agents | `shared/price-list.js` (`describePriceList`) | What a seller's agent and its bridge return. |
| Supply check | `shared/price-list.js` (`checkAvailability`) | "Can you supply 100 kg of tomatoes?" Answers yes, partly (and how much is short), no, not confirmed, below the minimum or not listed, and names the seller's own suppliers for the rest. |
| Market comparison | `shared/market-core.js` | Compares a shopping list across any set of sellers, honouring minimums, bulk breaks and the supply chain. No page needed. |

## Make a seller in five minutes

1. `node tools/new-seller.mjs --help` shows every option.
2. Write a price list, one item per line (see `examples/hill-farm/prices.txt`).
3. Run:

   ```
   node tools/new-seller.mjs --name "Hill Farm" --kind farm --prices examples/hill-farm/prices.txt --out ../hill-farm --location "12 Market Road, Ikeja, Lagos, Nigeria" --whatsapp +2348000000000 --currency NGN
   ```

4. The folder `../hill-farm` is a complete website. The command ends with the official checker's verdict (`checked ok`).
5. Put the folder on any https static host. Agents read some files from other websites, so these must be served with `Access-Control-Allow-Origin: *`: `inventory.json`, `agent-manifest.json`, `links.json`, `.well-known/*`, the `*.network.json` file and `img/*`. The generated `_headers` file does this on Netlify and Cloudflare Pages. On other hosts, add the same header yourself. Or run `node tools/serve-all.mjs`, which does it for you.
6. Check it from any other machine with the official partner checker:

   ```
   node vendor/agentify-website/scripts/check_partner.mjs https://your-host/hill_farm_stall
   ```

7. To list it in an Open Market, use the market's **Sell here** form instead of the command line. The command line is for developers who host their own site.

## What every generated seller gives other agents

- `get_price_list`: the live price list with freshness flags. Read-only.
- `check_availability`: the supply check above. Read-only, reserves nothing.
- `/.well-known/agent-facts`: an unsigned self-description of the agent.
- A network file the runtime loads, so a visitor can chat with the seller's agent in the browser. If the seller lists suppliers, its agent can ask them, with the visitor's consent at each hop.

## Use the parts in your own code

```js
import { parsePriceList } from './shared/stall-kit.js';
import { checkAvailability } from './shared/price-list.js';
import { createMarket } from './shared/market-core.js';
```

`createMarket({ sellers, fetchJson })` takes a list of `{id, name, role, base}` and returns `compare`, `listSellers` and `checkOrder`. The unit tests (`tests/unit.test.mjs`) show each one running with a fake web.

## Rules the toolkit keeps

- A seller's agent says "available" only when stock was confirmed recently. Otherwise it says so.
- Nothing here takes payment or places an order. An order is a message the buyer sends to the seller.
- A stall address and a contact are required for sellers made through Sell here. Trust facts (age, update history, reports) are shown as facts, never as a score.

Licence: MIT for Open Market. The runtime in `vendor/` is Apache 2.0 from Cognizant.
