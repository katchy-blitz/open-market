// The one action this seller shares with other agent websites, through its action bridge. The bridge loads
// this file in a hidden frame on this site's own origin. The frame has no page, so the list is read from the
// published inventory.json with the same freshness rules the page uses.
import { readPriceList } from "../price-list.js";

class BridgeActions {
  static registerActions(actions) {
    actions.register({
      name: "get_price_list",
      description: "Read this seller's live price list: each item's price, unit, minimum order, bulk price breaks, quantity left, whether its stock was confirmed recently and whether its price may be old, plus delivery, hours and the seller's page. Changes nothing. Call it before answering about prices, stock or delivery.",
      effect: "read",
      availability: "bridge",
      // It returns only what the public price list on this page already shows, so any agent site may read it.
      callerOrigins: ["*"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 200, description: "Optional item name, or the buyer's sentence. Leave out to list everything." },
          qty: { type: "number", minimum: 0.1, maximum: 100000, description: "Optional quantity the buyer wants, in the item's own unit. Picks the right bulk price." },
        },
      },
      execute: BridgeActions.priceList,
    });
  }

  static priceList(args) {
    return readPriceList(new URL("../inventory.json", import.meta.url).href, args || {});
  }
}

export const registerActions = BridgeActions.registerActions;
