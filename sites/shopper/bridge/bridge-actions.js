// The two read-only tools the Open Market shares with other agent websites, through its action bridge.
// The bridge loads this file in a hidden frame on the market's own origin. The frame has no page, so the market is
// rebuilt here from sellers.json with the same comparison rules the page uses (market-core.js).
// Both tools only read public price lists. Nothing here prepares or sends an order: that stays on the page, behind the visitor's confirmation.
import { createMarket } from "../market-core.js";
import { loadPrefs } from "../prefs.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "list_sellers",
      description: "List the sellers in the Open Market (farms, fisheries, farm-supply sellers, wholesalers, retailers) with their kind, location and when each last confirmed its stock. Read-only.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      execute: BridgeActions.list,
    });
    actions.register({
      name: "compare_sellers",
      description: "Compare a shopping list across the market's sellers and return, per seller, the lines it could fill with prices, totals, minimum orders, bulk breaks and whether stock and prices were confirmed recently. Fresh and available beats cheaper but unconfirmed. Read-only: it places no order.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["wants"],
        properties: {
          wants: {
            type: "array", minItems: 1, maxItems: 12, description: "What the buyer wants, one entry per item.",
            items: {
              type: "object", additionalProperties: false, required: ["query", "qty"],
              properties: {
                query: { type: "string", minLength: 1, maxLength: 60, description: "The item in the buyer's words, such as tomatoes." },
                qty: { type: "number", minimum: 0.1, maximum: 100000, description: "How much the buyer wants." },
                unit: { type: "string", maxLength: 15, description: "The buyer's unit, such as kg, dozen or bag. Leave out if none was given." },
              },
            },
          },
          buyer: { type: "string", enum: ["home", "shop", "wholesaler", "farm"], description: "Only if known: home (a household), shop (a shop or kitchen), wholesaler or farm. Otherwise leave out and a household is assumed." },
        },
      },
      execute: BridgeActions.compare,
    });
  }

  static async market() {
    const sellers = await (await fetch(new URL("../sellers.json", import.meta.url).href, { cache: "no-store", credentials: "omit" })).json();
    const list = Array.isArray(sellers) ? sellers : sellers.sellers || [];
    const fetchJson = async (url) => { const r = await fetch(url, { cache: "no-store", credentials: "omit" }); if (!r.ok) throw new Error(url + " answered " + r.status); return r.json(); };
    return { list, core: createMarket({ sellers: list, fetchJson, clock: { offset: 0 }, overrides: {}, getPrefs: loadPrefs, getBuyer: () => "home" }) };
  }

  static async list() {
    const { core } = await BridgeActions.market();
    return { sellers: await core.listSellers() };
  }

  static async compare(args) {
    const { core } = await BridgeActions.market();
    return core.compare(args.wants, args.buyer || "home");
  }
}

export const registerActions = BridgeActions.registerActions;
