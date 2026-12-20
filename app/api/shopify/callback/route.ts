import { getMongoDatabase } from "@/lib/mongodb";
import { getShopifyApiClient, getShopifyAppConfig } from "@/lib/shopify-app";
import { saveShopInstallation } from "@/lib/shops";
import { createHash } from "node:crypto";

const shopDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/i;

function errorRedirect(appUrl: string, reason: string): Response {
  const destination = new URL("/", appUrl);
  destination.searchParams.set("shopConnection", "error");
  destination.searchParams.set("reason", reason);
  return Response.redirect(destination);
}

export async function GET(request: Request) {
  let appUrl: string;
  try {
    appUrl = getShopifyAppConfig().appUrl;
  } catch (error) {
    console.error("Shopify callback configuration failed:", error);
    return Response.json(
      { error: "Shopify app configuration is incomplete." },
      { status: 503 },
    );
  }

  const url = new URL(request.url);
  const shopDomain = url.searchParams.get("shop")?.toLowerCase() ?? "";
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const timestamp = Number(url.searchParams.get("timestamp"));
  const hmac = url.searchParams.get("hmac");

  if (
    !shopDomainPattern.test(shopDomain) ||
    !state ||
    !code ||
    !hmac ||
    !Number.isFinite(timestamp) ||
    Math.abs(Date.now() / 1000 - timestamp) > 5 * 60
  ) {
    return errorRedirect(appUrl, "invalid_callback");
  }

  try {
    const validHmac = await getShopifyApiClient().utils.validateHmac(
      url.searchParams,
    );
    if (!validHmac) return errorRedirect(appUrl, "invalid_callback");

    const stateHash = createHash("sha256").update(state).digest("hex");
    const states = (await getMongoDatabase()).collection<{
      stateHash: string;
      userId: string;
      shopDomain: string;
      expiresAt: Date;
    }>("shopify_oauth_states");
    const pendingAuthorization = await states.findOneAndDelete({
      stateHash,
      shopDomain,
      expiresAt: { $gt: new Date() },
    });
    if (!pendingAuthorization) {
      return errorRedirect(appUrl, "expired_authorization");
    }

    const { clientId, clientSecret } = getShopifyAppConfig();
    const tokenResponse = await fetch(
      `https://${shopDomain}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          expiring: 1,
        }),
        cache: "no-store",
      },
    );

    let tokenBody: unknown;
    try {
      tokenBody = await tokenResponse.json();
    } catch {
      throw new Error("Shopify returned invalid token response JSON.");
    }

    if (
      !tokenResponse.ok ||
      typeof tokenBody !== "object" ||
      tokenBody === null ||
      !("access_token" in tokenBody) ||
      typeof tokenBody.access_token !== "string" ||
      !("expires_in" in tokenBody) ||
      typeof tokenBody.expires_in !== "number" ||
      !("refresh_token" in tokenBody) ||
      typeof tokenBody.refresh_token !== "string" ||
      !("refresh_token_expires_in" in tokenBody) ||
      typeof tokenBody.refresh_token_expires_in !== "number" ||
      !("scope" in tokenBody) ||
      typeof tokenBody.scope !== "string"
    ) {
      console.error(
        "Shopify token exchange failed with HTTP",
        tokenResponse.status,
      );
      return errorRedirect(appUrl, "token_exchange_failed");
    }

    const shop = await saveShopInstallation({
      userId: pendingAuthorization.userId,
      domain: shopDomain,
      accessToken: tokenBody.access_token,
      refreshToken: tokenBody.refresh_token,
      expiresIn: tokenBody.expires_in,
      refreshTokenExpiresIn: tokenBody.refresh_token_expires_in,
      scopes: tokenBody.scope,
    });

    const destination = new URL("/", appUrl);
    destination.searchParams.set("shopConnection", "connected");
    destination.searchParams.set("shopId", shop.id);
    return Response.redirect(destination);
  } catch (error) {
    console.error("Shopify OAuth callback failed:", error);
    return errorRedirect(appUrl, "authorization_failed");
  }
}
