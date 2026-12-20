import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { getAuthenticatedUser, hasSameOrigin } from "@/lib/auth";
import { getMongoDatabase } from "@/lib/mongodb";
import { getShopifyAppConfig } from "@/lib/shopify-app";
import { isNextPrerenderInterruption } from "@/lib/next-prerender";

const shopDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/i;

const connectSchema = z.object({
  shop: z.string().trim().min(1).max(255),
});

async function createAuthorizationUrl(userId: string, shopDomain: string) {
  const config = getShopifyAppConfig();
  const state = randomBytes(32).toString("base64url");
  const stateHash = createHash("sha256").update(state).digest("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const states = (await getMongoDatabase()).collection("shopify_oauth_states");

  await states.createIndex({ stateHash: 1 }, { unique: true });
  await states.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await states.insertOne({
    stateHash,
    userId,
    shopDomain,
    expiresAt,
    createdAt: new Date(),
  });

  const authorizationUrl = new URL(
    `https://${shopDomain}/admin/oauth/authorize`,
  );
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("scope", config.scopes.join(","));
  authorizationUrl.searchParams.set(
    "redirect_uri",
    `${config.appUrl}/api/shopify/callback`,
  );
  authorizationUrl.searchParams.set("state", state);

  return authorizationUrl.toString();
}

function configurationError(error: unknown): Response {
  if (isNextPrerenderInterruption(error)) throw error;
  console.error("Shopify connection configuration is incomplete:", error);
  return Response.json(
    {
      error:
        "Shopify connection is not configured yet. The app owner must set SHOPIFY_APP_URL, SHOPIFY_CLIENT_ID, and SHOPIFY_CLIENT_SECRET.",
    },
    { status: 503 },
  );
}

function startError(error: unknown): Response {
  if (isNextPrerenderInterruption(error)) throw error;
  console.error("Could not prepare Shopify authorization:", error);
  return Response.json(
    {
      error:
        "Could not start Shopify authorization. Check the app's MongoDB connection and Shopify app settings.",
    },
    { status: 500 },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json({ error: "Sign in before connecting Shopify." }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parsedBody = connectSchema.safeParse(body);
    const domain = parsedBody.success
      ? parsedBody.data.shop
          .replace(/^https?:\/\//i, "")
          .replace(/\/.*$/, "")
          .toLowerCase()
      : "";
    if (!domain || !shopDomainPattern.test(domain)) {
      return Response.json(
        { error: "Enter a valid your-store.myshopify.com domain." },
        { status: 400 },
      );
    }

    let authorizationUrl: string;
    try {
      authorizationUrl = await createAuthorizationUrl(user.uid, domain);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("Shopify public app configuration is incomplete")
      ) {
        return configurationError(error);
      }
      return startError(error);
    }

    return Response.json(
      { authorizationUrl },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return startError(error);
  }
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json({ error: "Sign in before connecting Shopify." }, { status: 401 });
    }

    const domain = new URL(request.url).searchParams
      .get("shop")
      ?.trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase();
    if (!domain || !shopDomainPattern.test(domain)) {
      return Response.json(
        { error: "Enter a valid your-store.myshopify.com domain." },
        { status: 400 },
      );
    }

    const authorizationUrl = await createAuthorizationUrl(user.uid, domain);
    return Response.redirect(authorizationUrl);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("Shopify public app configuration is incomplete")
    ) {
      return configurationError(error);
    }
    return startError(error);
  }
}
