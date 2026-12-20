import "server-only";

import { randomUUID } from "node:crypto";
import { getMongoDatabase } from "@/lib/mongodb";
import {
  decryptShopifyToken,
  encryptShopifyToken,
} from "@/lib/shopify-token-crypto";
import { runWithShopifyContext } from "@/lib/shopify-context";
import { getShopifyAppConfig } from "@/lib/shopify-app";

type ShopDocument = {
  id: string;
  domain: string;
  status: "connected" | "uninstalled";
  encryptedAccessToken?: string;
  encryptedRefreshToken?: string;
  accessTokenExpiresAt?: Date;
  refreshTokenExpiresAt?: Date;
  scopes?: string;
  refreshLeaseId?: string;
  refreshLeaseExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
};

type MembershipDocument = {
  userId: string;
  shopId: string;
  role: "owner" | "member";
  createdAt: Date;
};

export type ConnectedShop = {
  id: string;
  domain: string;
};

export class ShopAccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ShopAccessError";
  }
}

let indexesPromise: Promise<void> | undefined;
const refreshOperations = new Map<string, Promise<string>>();

async function ensureIndexes() {
  if (!indexesPromise) {
    indexesPromise = (async () => {
      const database = await getMongoDatabase();
      await Promise.all([
        database.collection<ShopDocument>("shops").createIndex(
          { domain: 1 },
          { unique: true },
        ),
        database
          .collection<MembershipDocument>("shop_memberships")
          .createIndex({ userId: 1, shopId: 1 }, { unique: true }),
      ]);
    })();
  }
  await indexesPromise;
}

export async function listUserShops(userId: string): Promise<ConnectedShop[]> {
  await ensureIndexes();
  const database = await getMongoDatabase();
  const memberships = await database
    .collection<MembershipDocument>("shop_memberships")
    .find({ userId }, { projection: { _id: 0, shopId: 1 } })
    .toArray();
  if (memberships.length === 0) return [];

  const shopIds = memberships.map((membership) => membership.shopId);
  const shops = await database
    .collection<ShopDocument>("shops")
    .find(
      { id: { $in: shopIds }, status: "connected" },
      { projection: { _id: 0, id: 1, domain: 1 } },
    )
    .sort({ domain: 1 })
    .toArray();

  return shops.map(({ id, domain }) => ({ id, domain }));
}

export async function saveShopInstallation({
  userId,
  domain,
  accessToken,
  refreshToken,
  expiresIn,
  refreshTokenExpiresIn,
  scopes,
}: {
  userId: string;
  domain: string;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshTokenExpiresIn: number;
  scopes: string;
}): Promise<ConnectedShop> {
  await ensureIndexes();
  const database = await getMongoDatabase();
  const shops = database.collection<ShopDocument>("shops");
  const now = new Date();
  const id = randomUUID();

  await shops.updateOne(
    { domain },
    {
      $set: {
        status: "connected",
        encryptedAccessToken: encryptShopifyToken(accessToken),
        encryptedRefreshToken: encryptShopifyToken(refreshToken),
        accessTokenExpiresAt: new Date(now.getTime() + expiresIn * 1000),
        refreshTokenExpiresAt: new Date(
          now.getTime() + refreshTokenExpiresIn * 1000,
        ),
        scopes,
        updatedAt: now,
      },
      $setOnInsert: { id, domain, createdAt: now },
      $unset: { refreshLeaseId: "", refreshLeaseExpiresAt: "" },
    },
    { upsert: true },
  );

  const shop = await shops.findOne({ domain });
  if (!shop) throw new Error("The Shopify store installation could not be saved.");

  await database.collection<MembershipDocument>("shop_memberships").updateOne(
    { userId, shopId: shop.id },
    {
      $setOnInsert: {
        userId,
        shopId: shop.id,
        role: "owner",
        createdAt: now,
      },
    },
    { upsert: true },
  );

  return { id: shop.id, domain: shop.domain };
}

async function refreshShopAccessToken(shopId: string): Promise<string> {
  const currentOperation = refreshOperations.get(shopId);
  if (currentOperation) return currentOperation;

  const operation = refreshShopAccessTokenAcrossInstances(shopId);
  refreshOperations.set(shopId, operation);
  try {
    return await operation;
  } finally {
    refreshOperations.delete(shopId);
  }
}

async function refreshShopAccessTokenAcrossInstances(
  shopId: string,
): Promise<string> {
  const database = await getMongoDatabase();
  const shops = database.collection<ShopDocument>("shops");
  const waitUntil = Date.now() + 25_000;

  while (Date.now() < waitUntil) {
    const leaseId = randomUUID();
    const now = new Date();
    const lockedShop = await shops.findOneAndUpdate(
      {
        id: shopId,
        status: "connected",
        $or: [
          { refreshLeaseExpiresAt: { $exists: false } },
          { refreshLeaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          refreshLeaseId: leaseId,
          refreshLeaseExpiresAt: new Date(now.getTime() + 30_000),
        },
      },
      { returnDocument: "after" },
    );

    if (lockedShop) {
      try {
        const latestShop = await shops.findOne({ id: shopId, status: "connected" });
        if (!latestShop) {
          throw new ShopAccessError("This Shopify store is no longer connected.", 403);
        }

        if (
          latestShop.accessTokenExpiresAt &&
          latestShop.accessTokenExpiresAt.getTime() > Date.now() + 60_000 &&
          latestShop.encryptedAccessToken
        ) {
          return decryptShopifyToken(latestShop.encryptedAccessToken);
        }

        if (
          !latestShop.encryptedRefreshToken ||
          !latestShop.refreshTokenExpiresAt ||
          latestShop.refreshTokenExpiresAt.getTime() <= Date.now()
        ) {
          throw new ShopAccessError(
            "Shopify authorization expired. Reconnect this store.",
            401,
          );
        }

        const { clientId, clientSecret } = getShopifyAppConfig();
        const response = await fetch(
          `https://${latestShop.domain}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              client_id: clientId,
              client_secret: clientSecret,
              grant_type: "refresh_token",
              refresh_token: decryptShopifyToken(
                latestShop.encryptedRefreshToken,
              ),
            }),
            cache: "no-store",
          },
        );

        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new Error("Shopify token refresh returned invalid JSON.");
        }

        if (
          !response.ok ||
          typeof body !== "object" ||
          body === null ||
          !("access_token" in body) ||
          typeof body.access_token !== "string" ||
          !("expires_in" in body) ||
          typeof body.expires_in !== "number" ||
          !("refresh_token" in body) ||
          typeof body.refresh_token !== "string" ||
          !("refresh_token_expires_in" in body) ||
          typeof body.refresh_token_expires_in !== "number"
        ) {
          throw new ShopAccessError(
            "Shopify authorization could not be refreshed. Reconnect this store.",
            401,
          );
        }

        const refreshedAt = new Date();
        const update = await shops.updateOne(
          { id: shopId, refreshLeaseId: leaseId },
          {
            $set: {
              encryptedAccessToken: encryptShopifyToken(body.access_token),
              encryptedRefreshToken: encryptShopifyToken(body.refresh_token),
              accessTokenExpiresAt: new Date(
                refreshedAt.getTime() + body.expires_in * 1000,
              ),
              refreshTokenExpiresAt: new Date(
                refreshedAt.getTime() + body.refresh_token_expires_in * 1000,
              ),
              updatedAt: refreshedAt,
            },
            $unset: { refreshLeaseId: "", refreshLeaseExpiresAt: "" },
          },
        );
        if (update.matchedCount !== 1) {
          throw new Error("Shopify token refresh lease was lost.");
        }

        return body.access_token;
      } finally {
        await shops.updateOne(
          { id: shopId, refreshLeaseId: leaseId },
          { $unset: { refreshLeaseId: "", refreshLeaseExpiresAt: "" } },
        );
      }
    }

    const latestShop = await shops.findOne({ id: shopId, status: "connected" });
    if (
      latestShop?.accessTokenExpiresAt &&
      latestShop.accessTokenExpiresAt.getTime() > Date.now() + 60_000 &&
      latestShop.encryptedAccessToken
    ) {
      return decryptShopifyToken(latestShop.encryptedAccessToken);
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error("Timed out waiting for Shopify token refresh.");
}

export async function withAuthorizedShop<T>(
  userId: string,
  shopId: string,
  operation: () => Promise<T>,
): Promise<T> {
  await ensureIndexes();
  const database = await getMongoDatabase();
  const membership = await database
    .collection<MembershipDocument>("shop_memberships")
    .findOne({ userId, shopId });
  if (!membership) {
    throw new ShopAccessError("You do not have access to this Shopify store.", 403);
  }

  const shop = await database
    .collection<ShopDocument>("shops")
    .findOne({ id: shopId, status: "connected" });
  if (!shop) {
    throw new ShopAccessError("This Shopify store is not connected.", 404);
  }

  const accessToken =
    shop.accessTokenExpiresAt &&
    shop.accessTokenExpiresAt.getTime() > Date.now() + 60_000 &&
    shop.encryptedAccessToken
      ? decryptShopifyToken(shop.encryptedAccessToken)
      : await refreshShopAccessToken(shopId);

  return runWithShopifyContext(
    { shopDomain: shop.domain, accessToken },
    operation,
  );
}

export async function assertShopMembership(
  userId: string,
  shopId: string,
): Promise<void> {
  await ensureIndexes();
  const database = await getMongoDatabase();
  const membership = await database
    .collection<MembershipDocument>("shop_memberships")
    .findOne({ userId, shopId });
  if (!membership) {
    throw new ShopAccessError("You do not have access to this Shopify store.", 403);
  }

  const shop = await database
    .collection<ShopDocument>("shops")
    .findOne({ id: shopId, status: "connected" }, { projection: { id: 1 } });
  if (!shop) {
    throw new ShopAccessError("This Shopify store is not connected.", 404);
  }
}

export async function markShopUninstalled(domain: string): Promise<void> {
  const database = await getMongoDatabase();
  await database.collection<ShopDocument>("shops").updateOne(
    { domain },
    {
      $set: { status: "uninstalled", updatedAt: new Date() },
      $unset: {
        encryptedAccessToken: "",
        encryptedRefreshToken: "",
        accessTokenExpiresAt: "",
        refreshTokenExpiresAt: "",
        refreshLeaseId: "",
        refreshLeaseExpiresAt: "",
      },
    },
  );
}

export async function deleteShopData(domain: string): Promise<void> {
  const database = await getMongoDatabase();
  const shop = await database
    .collection<ShopDocument>("shops")
    .findOne({ domain }, { projection: { id: 1 } });
  if (!shop) return;

  await Promise.all([
    database.collection<ShopDocument>("shops").deleteOne({ id: shop.id }),
    database
      .collection<MembershipDocument>("shop_memberships")
      .deleteMany({ shopId: shop.id }),
    database.collection("chat_sessions").deleteMany({ shopId: shop.id }),
  ]);
}
