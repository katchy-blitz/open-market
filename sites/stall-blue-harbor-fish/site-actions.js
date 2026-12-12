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
    actions.register({
      name: "check_availability",
      description: "Check whether this seller can supply a given amount of one item right now. Says yes, partly (and how much is short), no, not confirmed recently, below the minimum order, or not listed, with the price and total. When the seller cannot fill it alone it names its own suppliers, so you can ask them for the rest. Changes nothing. Call it when a buyer asks whether the seller can supply a quantity.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["item", "qty"],
        properties: {
          item: { type: "string", minLength: 1, maxLength: 80, description: "The item, such as tomatoes." },
          qty: { type: "number", minimum: 0.1, maximum: 100000, description: "How much the buyer needs." },
          unit: { type: "string", maxLength: 15, description: "The buyer's unit, such as kg or dozen. Leave out only if the amount is in the item's own unit. Converts to crates or bags when the seller sells that way." },
        },
      },
      execute: SiteActions.check,
    });
  }

  static check(args) {
    return App.page.check(args || {});
  }

  static priceList(args) {
    return App.page.priceList(args || {});
  }
}

export const registerActions = SiteActions.registerActions;
