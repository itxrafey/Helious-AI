import "server-only";
import "@shopify/shopify-api/adapters/node";

import { ApiVersion, shopifyApi } from "@shopify/shopify-api";

export const DEFAULT_SHOPIFY_SCOPES = [
  "read_products",
  "write_products",
  "read_inventory",
  "write_inventory",
  "read_orders",
  "write_publications",
];

export function getShopifyAppConfig() {
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  const appUrl = process.env.SHOPIFY_APP_URL;

  if (!clientId || !clientSecret || !appUrl) {
    throw new Error(
      "Shopify public app configuration is incomplete. Set SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, and SHOPIFY_APP_URL.",
    );
  }

  const parsedAppUrl = new URL(appUrl);
  if (
    (process.env.NODE_ENV === "production" && parsedAppUrl.protocol !== "https:") ||
    parsedAppUrl.username ||
    parsedAppUrl.password
  ) {
    throw new Error("SHOPIFY_APP_URL must be a secure HTTPS app origin.");
  }

  const scopes = (process.env.SHOPIFY_SCOPES ?? DEFAULT_SHOPIFY_SCOPES.join(","))
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);

  return {
    clientId,
    clientSecret,
    appUrl: parsedAppUrl.origin,
    scopes,
  };
}

let shopifyApiClient: ReturnType<typeof shopifyApi> | undefined;

export function getShopifyApiClient() {
  if (shopifyApiClient) return shopifyApiClient;

  const config = getShopifyAppConfig();
  const appUrl = new URL(config.appUrl);
  shopifyApiClient = shopifyApi({
    apiKey: config.clientId,
    apiSecretKey: config.clientSecret,
    scopes: config.scopes,
    hostName: appUrl.host,
    hostScheme: appUrl.protocol.slice(0, -1) as "http" | "https",
    apiVersion: ApiVersion.April26,
    isEmbeddedApp: false,
  });
  return shopifyApiClient;
}
