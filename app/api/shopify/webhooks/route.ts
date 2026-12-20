import { createHmac, timingSafeEqual } from "node:crypto";
import { getMongoDatabase } from "@/lib/mongodb";
import {
  deleteShopData,
  markShopUninstalled,
} from "@/lib/shops";

const shopDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/i;

function isValidWebhookHmac(body: Buffer, receivedHmac: string | null): boolean {
  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!secret || !receivedHmac) return false;

  const expected = createHmac("sha256", secret).update(body).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(receivedHmac, "base64");
  } catch {
    return false;
  }

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function POST(request: Request) {
  const body = Buffer.from(await request.arrayBuffer());
  if (
    !isValidWebhookHmac(
      body,
      request.headers.get("x-shopify-hmac-sha256"),
    )
  ) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  const topic = request.headers.get("x-shopify-topic");
  const shopDomain = request.headers
    .get("x-shopify-shop-domain")
    ?.toLowerCase();
  if (!topic || !shopDomain || !shopDomainPattern.test(shopDomain)) {
    return Response.json({ error: "Invalid Shopify webhook headers." }, { status: 400 });
  }

  try {
    switch (topic) {
      case "app/uninstalled":
        await markShopUninstalled(shopDomain);
        break;
      case "customers/redact": {
        const database = await getMongoDatabase();
        const shop = await database
          .collection<{ id: string }>("shops")
          .findOne({ domain: shopDomain }, { projection: { id: 1 } });
        if (shop) {
          await database
            .collection("chat_sessions")
            .deleteMany({ shopId: shop.id });
        }
        break;
      }
      case "shop/redact":
        await deleteShopData(shopDomain);
        break;
      case "customers/data_request":
        break;
      default:
        return Response.json({ error: "Unsupported webhook topic." }, { status: 404 });
    }

    return new Response(null, { status: 200 });
  } catch (error) {
    console.error(`Shopify webhook ${topic} failed:`, error);
    return Response.json(
      { error: "Could not process Shopify webhook." },
      { status: 500 },
    );
  }
}
