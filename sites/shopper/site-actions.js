// What the Open Market page lets an assistant do. Each action wraps a method on App.page, so the assistant and
// the page's own buttons follow the same rules. Only the names in agent-manifest.json "actions.agentTools" are tools.
import { App } from "./market.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.listSellersAction());
    actions.register(SiteActions.compareAction());
    actions.register(SiteActions.prepareOrderAction());
  }

  static listSellersAction() {
    return {
      name: "list_sellers",
      description: "List the sellers in this market (farms, fisheries, farm-supply sellers, wholesalers, retailers) with their kind, location, when each last confirmed its stock, and the link to each seller's own page. Also returns which kind of buyer the visitor chose. Changes nothing. Call it to answer who is in the market, and for a seller's link.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      execute: SiteActions.listSellers,
    };
  }

  static listSellers() {
    return App.page.listSellers();
  }

  static compareAction() {
    return {
      name: "compare_sellers",
      description: "Compare a shopping list across sellers and show the result on the page. For each wanted item it picks the best seller: fresh and available beats cheaper but unconfirmed. It honours minimum orders and bulk price breaks, converts kg into crates or sacks where sellers sell that way, and says why other sellers were skipped. Returns one order group per seller. Call it only when the visitor asks to find, price or compare items. Use the *_text fields when you write amounts. Only items marked available are firm: say so when stock or a price is not confirmed recently.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["wants"],
        properties: {
          wants: {
            type: "array", minItems: 1, maxItems: 12,
            description: "What the visitor wants, one entry per item.",
            items: {
              type: "object", additionalProperties: false, required: ["query", "qty"],
              properties: {
                query: { type: "string", minLength: 1, maxLength: 60, description: "The item in the visitor's words, such as tomatoes." },
                qty: { type: "number", minimum: 0.1, maximum: 100000, description: "How much the visitor wants." },
                unit: { type: "string", maxLength: 15, description: "The visitor's unit, such as kg, dozen or bag. Leave out if they gave none." },
              },
            },
          },
          buyer: { type: "string", enum: ["home", "shop", "wholesaler", "farm"], description: "Only if the visitor said what kind of buyer they are: home (a household), shop (a shop or kitchen), wholesaler (buying to resell in bulk) or farm. Otherwise leave out: the page knows." },
        },
      },
      execute: SiteActions.compare,
    };
  }

  static compare(args) {
    return App.page.compare(args.wants, args.buyer);
  }

  static prepareOrderAction() {
    return {
      name: "prepare_order",
      description: "Prepare an order request for ONE seller, using seller_id and the item_id and qty values from website_compare_sellers in this same turn. The browser asks the visitor to confirm. It only prepares the message: the visitor presses send on the page, and the seller confirms by replying. Nothing is paid or placed. Call it only when the visitor asks to order. If the site refuses, tell the visitor result.reason.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["seller_id", "lines"],
        properties: {
          seller_id: { type: "string", enum: App.page.sellerIds(), description: "The seller, from website_compare_sellers." },
          lines: {
            type: "array", minItems: 1, maxItems: 20, description: "What to order from this seller.",
            items: {
              type: "object", additionalProperties: false, required: ["item_id", "qty"],
              properties: {
                item_id: { type: "string", maxLength: 80, description: "The item_id from website_compare_sellers." },
                qty: { type: "number", minimum: 0.1, maximum: 100000, description: "The qty from website_compare_sellers, in the seller's own unit." },
              },
            },
          },
          note: { type: "string", maxLength: 160, description: "Optional short note for the seller, such as a delivery day the visitor asked for." },
        },
      },
      execute: SiteActions.prepareOrder,
    };
  }

  static prepareOrder(args) {
    return App.page.prepareOrder(args);
  }
}

export const registerActions = SiteActions.registerActions;
