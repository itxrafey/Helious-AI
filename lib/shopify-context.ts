import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

export type ShopifyRequestContext = {
  shopDomain: string;
  accessToken: string;
};

const shopifyRequestContext = new AsyncLocalStorage<ShopifyRequestContext>();

export function runWithShopifyContext<T>(
  context: ShopifyRequestContext,
  operation: () => Promise<T>,
): Promise<T> {
  return shopifyRequestContext.run(context, operation);
}

export function getShopifyRequestContext(): ShopifyRequestContext {
  const context = shopifyRequestContext.getStore();
  if (!context) {
    throw new Error("A connected Shopify store is required for this request.");
  }
  return context;
}
