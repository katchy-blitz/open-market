# Open Market

A farm-to-shelf market where **every seller is its own website with its own agent**. Farms, fisheries, farm-supply sellers, wholesalers and retailers each publish a live price list. A shopper's assistant compares them, checks how fresh each price and stock figure is, and prepares an order request that you send to the seller by WhatsApp, email or text.

Built for the Open Agentic Web Challenge on Cognizant's official runtime (`vendor/agentify-website/`, Apache 2.0, copied unchanged into every site).

## Try it with no key

The chat works straight away, with a real language model when the site owner has connected one (see `DEPLOY.md`: a free Groq key) and the built-in assistant as the fallback. The network file declares a **publisher-funded** router, which is the challenge's own setting for "free to test": the site answers chat requests itself through `/basic/v1`, with a built-in rules-based assistant that reads shopping lists, calls the market's tools and reports the results. Visitors who want a full AI model add their own key under **AI model settings** in the chat. The owner can also plug in one funded key on the server (see `DEPLOY.md`).

## What is new in 0.10

- **A real model by default.** The site's `/basic/v1` endpoint forwards chat to a language model the owner configures (Groq's free tier works). If that model is busy or over its limit, a second model is tried, then the built-in rules-based assistant, so the chat never fails. The key stays on the server. Open-ended requests ("I run a restaurant and need ingredients for 150 meals") are handled by the model: it works out a shopping list, compares sellers and explains minimums.
- **Product photos.** Sellers add up to 2 photos per item in Manage. The browser shrinks each to a small JPEG; buyers see a thumbnail in comparisons, in the basket and in their request, and can open it larger. Sample stalls show small illustrations.
- **Sell here stalls join the agent network.** A new stall is added to the market's own agent network (checked with the official checker) so the assistant can ask it questions, still behind the visitor's consent card.
- **Supply check between agents.** Each seller shares `check_availability`: "can you supply 200 kg of tomatoes?" answers yes, partly (and how much is short), no, not confirmed, below the minimum or not listed, converting kg to crates or bags. When it cannot fill the order alone, the seller's agent asks its own suppliers for the rest.
- **Trust facts, not a score.** Stalls made with Sell here show how long they have been listed, how often prices and stock were updated, their address and contact, photos, and anonymous buyer reports (three different buyers flag a stall for everyone). The site owner can mark a stall "Checked by Open Market" by hand. Open Market cannot verify identities and says so.
- **A directory for agents.** `/api/directory` lists every seller with its agent files, shared tools and trust facts.
- **A toolkit for developers.** See `docs/TOOLKIT.md`.

## The distribution chain

- Farms and fisheries sell to wholesalers.
- Wholesalers sell in bulk only, to shops, kitchens and retailers. A household may buy from a wholesaler only if its order meets the bulk minimum.
- Retailers sell to households.
- Farm suppliers sell to farms.

The market page groups stalls by these tiers. Sample stalls are labelled **Sample** wherever they appear.

## Sites

| Site | Role |
| --- | --- |
| `sites/shopper` | The market: stalls by tier, shopping-list form, assistant, your requests, Sell here |
| `sites/stall-*` (8 samples) | Two farms, a fishery, a farm-supply co-op, two wholesalers, a grocer and a village shop |
| `live/` | Stalls created through **Sell here** (created while the server runs; kept between restarts) |

## Run it on your computer

1. Install Node 22 or newer (nodejs.org).
2. Double-click `Start Open Market.bat` (Windows) or run `./start-open-market.sh`. Or: `node tools/build.mjs` then `node tools/serve-all.mjs`.
3. Open http://127.0.0.1:8080/ (use `127.0.0.1`, not `localhost`, for the market).

Locally each seller has its own port (8081 to 8088 for the samples, 8101 and up for stalls you create), because the runtime only allows plain http between loopback addresses.

Old files from earlier versions are removed automatically when you start the program (`tools/cleanup-old-files.mjs`). It only deletes a fixed list of leftovers and never touches `live/` or `vendor/`.

## Put it on a public URL

See `DEPLOY.md`. In short: one Node host, a wildcard domain and HTTPS, and two settings (`OPEN_MARKET_DOMAIN`, `OPEN_MARKET_SCHEME`). The market is then `https://your-domain/` and each seller is `https://<seller>.your-domain/`.

## Keeping stalls on a free host

Hosts like Render's free plan forget their files on restart. Set `OPEN_MARKET_STORE_REPO` and `OPEN_MARKET_STORE_TOKEN` (a private GitHub repo and a token limited to it) and stalls made with Sell here are saved there and restored on start. See `DEPLOY.md`. Off by default.

## Selling and managing stalls

- **Sell here** creates a real stall with one button, from a name, a seller type, and a pasted price list. Wholesalers must set a bulk minimum.
- **Manage** (in Sell here, under My stalls) lets the owner change prices, add or remove items, update stock, and **delete the stall** (after typing its name). Ownership is a secret key kept in the browser that created the stall; the server stores only its hash.
- A stall address (street, city and country) is required, and buyers see it. Before a buyer sends an order, the page and the assistant remind them to check the seller is genuine and prefer paying on delivery. Open Market does not handle payments.
- A stall page shows visitors the price list only. It never shows owner controls.

## How it fits the challenge

- **Network file and runtime:** every site has `agent-manifest.json`, a network `.hocon`, the generated `.network.json`, and the official `runtime/`, built by `tools/build.mjs` and verified with the official `--check` in the build and in the unit tests.
- **Interface for users and agents:** the page has its own buttons. The same operations are registered as site actions, so the assistant and the buttons follow the same rules.
- **Called by other agents:** each seller shares one read-only tool, its live price list. The market shares two read-only tools, `list_sellers` and `compare_sellers`, so another agent site can compare a shopping list across the whole market. Neither can place an order. Any agent website can call them.
- **Calls other agents:** the shopper asks any seller's assistant a question. Corner Basket Grocer asks Metro Fresh Wholesale, which asks the farms: a real chain of sites, each hop behind its own consent card.
- **LLM settings:** the official settings panel (own key, OpenAI-compatible providers, Otari). Default is the free router above.
- **Optional extras:** NANDA-style agent facts (below). Otari is available as a provider in the settings but is not required by this project.

## Connecting another agentic website

An outside developer can join in three ways:
- **Make a seller site with the toolkit** (`docs/TOOLKIT.md`), host it anywhere over https, and check it with the official `check_partner.mjs`. The result is a normal seller agent.
- **Read the market.** The market shares two read-only tools (`list_sellers`, `compare_sellers`) through its action bridge, open to any website's agent, and lists every seller with its agent files and trust facts at `/api/directory`.
- **Be listed in the market's network.** The market's agent only calls the origins in its `allowed_peers` list, by design, so a site is added by the owner (or made with Sell here), not by anyone pasting a URL. That is a deliberate security choice.

## Live demo

Open Market runs at **https://openmarket.dpdns.org/**, hosted on Render with Node 22 and one subdomain per seller. It passes Cognizant's official `check_partner.mjs`. The chat is answered by a Groq language model, with a second model and a built-in assistant as fallbacks. Stalls created through Sell here are saved to a private repository and survive restarts. The generated files committed to this repository were built in local mode; every deploy rebuilds them with the public domain (see `DEPLOY.md`).

## NANDA

Every site publishes `/.well-known/agent-facts`, an unsigned, NANDA-style self-description of the agent (identity, endpoints, capabilities, skills). It is linked from each page. It does **not** register anything in the NANDA Index (the paper describes the format; there is no public sign-up to call), and it says so in the file. It changes nothing else in the project.

## Buyers are asking for (the Wanted board)

When a buyer searches for something no seller has, the market keeps an anonymous note: only the words searched (up to 40 characters), the buyer type (household, shop, wholesaler, farm), the usual quantity, and first and last times. No names, no contact details, no IP address is stored. The same ask from the same visitor within 10 minutes is counted once, notes expire after 30 days, and the list holds at most 400 entries.

Sellers see these in their stall's Manage view under "Buyers are asking for", filtered to buyers their kind of stall can serve, with an "Add" button that drops the item into their price list. It is saved with the stalls (as `wanted.json` in the private data repo) so it survives a restart. There is no push notification: a seller has to open Manage to see it.

## Stale data never misleads

Each item carries `stock_checked_at` and `price_checked_at`. A seller sets how old is too old (default 24 hours for stock, 7 days for prices). Older stock is shown as **not confirmed** and is never offered as available. Older prices carry a "may have changed" flag.

## Currency

Prices default to US dollars. In **Display settings** choose another currency; rates are fetched automatically (open.er-api.com, cached 12 hours). If no rate is available the seller's own currency is shown. Order messages stay in the seller's currency.

## Accessibility and phones

Skip link, dialog panel with focus handling (Escape closes and returns focus), labelled controls, live status messages, WCAG AA text contrast on the palette, reduced-motion support, tap targets of 44 pixels, and no sideways scrolling at 390 pixels wide.

## Add your own seller from the command line

```
node tools/new-seller.mjs --name "Hill Farm" --kind farm --offers "tomatoes and eggs" --prices prices.txt --out ../hill-farm
```

`prices.txt` is one item per line (`Tomatoes 2.40 per kg`). The result is a complete static site.

## Tests

- `node --test tests/unit.test.mjs`: freshness, comparison, chain rules, official schema rules and the official network checker on every site.
- With the sites running: `NODE_PATH=$(npm root -g) node tests/e2e.mjs` drives a real browser against the official runtime with a scripted fake AI (tool calls, consent cards, confirmation, Sell here, Manage, delete, accessibility). It also runs against a public-style setup (https and subdomains).
- `node tests/persist.mjs`: stalls survive a restart that wipes the data folder (uses a pretend GitHub).
- `node tests/keyless.mjs`: a first-time visitor with no key gets answers from the free assistant.
- `node tests/model-route.mjs`: the chat endpoint with a real model behind it (a pretend Groq): it answers, falls back to a second model, then to the built-in assistant, and never leaks the key.
- `NODE_PATH=$(npm root -g) node tests/shots.mjs` (with the server running): takes the project-page screenshots into `screenshots-final/`.

## Using a real model with your own key

Open the chat's **AI model settings**, pick a provider (for example Groq: address `https://api.groq.com/openai/v1`, a tool-calling model such as `openai/gpt-oss-120b`), paste your key and save. Keys stay in your browser and are never put in files.

## Scope and design choices

- **No payments.** Open Market prepares a request; the buyer and seller settle it directly. Buyers are reminded to check a seller before paying.
- **Trust facts, not a score.** Each stall shows its age, update history, address, contact, photos and anonymous buyer reports. Open Market does not claim to verify identities; the site owner can mark a stall "Checked by Open Market" by hand.
- **Privacy.** There are no passwords. Profiles and history stay in the buyer's browser; stalls are stored by the server. The Wanted board keeps only anonymous search words.
- **Up to 24 product photos per stall**, shrunk in the browser and stored with the stall.
- **A closed set of peers.** The market's agent calls only the origins in its `allowed_peers` list, each after the visitor's consent.

## Licence

MIT for Open Market (see `LICENSE`). `vendor/agentify-website/` is from Cognizant's agentic-web repository under Apache 2.0.
