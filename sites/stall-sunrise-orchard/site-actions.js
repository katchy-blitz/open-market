// What this seller's page lets an assistant do: read the live price list. Nothing else.
import { App } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_price_list",
      description: "Read this seller's live price list: each item's price, unit, minimum order, bulk price breaks, quantity left, whether its stock was confirmed recently and whether its price may be old, plus delivery, hours and the seller's own page. Changes nothing. Call it before answering about prices, stock or delivery, with a query for one item or the buyer's sentence, and qty when the buyer says how much.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 200, description: "Optional item name, or the buyer's sentence. Leave out to list everything." },
          qty: { type: "number", minimum: 0.1, maximum: 100000, description: "Optional quantity the buyer wants, in the item's own unit. Picks the right bulk price." },
        },
      },
      execute: SiteActions.priceList,
    });
  }

  static priceList(args) {
    return App.page.priceList(args || {});
  }
}

export const registerActions = SiteActions.registerActions;
