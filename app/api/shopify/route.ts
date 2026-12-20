import { z } from "zod";
import { getAuthenticatedUser, hasSameOrigin } from "@/lib/auth";
import {
  deleteProduct,
  getStoreOverview,
  listAllProducts,
  listOrders,
  shopifyAdminFetch,
  updateInventory,
  updateProduct,
} from "@/lib/shopify-admin";
import { ShopAccessError, withAuthorizedShop } from "@/lib/shops";

const shopIdSchema = z.string().uuid();

const postActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateInventory"),
    shopId: shopIdSchema,
    inventoryItemId: z.string().min(1),
    quantity: z.number().int(),
  }),
  z.object({
    action: z.literal("deleteProduct"),
    shopId: shopIdSchema,
    id: z.string().min(1),
  }),
  z.object({
    action: z.literal("toggleStatus"),
    shopId: shopIdSchema,
    id: z.string().min(1),
  }),
]);

function errorResponse(error: unknown): Response {
  if (error instanceof ShopAccessError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  console.error("Shopify API request failed:", error);
  return Response.json({ error: "Shopify request failed." }, { status: 500 });
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const parsedShopId = shopIdSchema.safeParse(url.searchParams.get("shopId"));
  if (!parsedShopId.success) {
    return Response.json({ error: "A valid shopId is required." }, { status: 400 });
  }

  try {
    const result = await withAuthorizedShop(
      user.uid,
      parsedShopId.data,
      async () => {
        switch (action) {
          case "products":
            return listAllProducts();
          case "orders":
            return listOrders();
          case "overview":
            return getStoreOverview();
          case "health":
            return shopifyAdminFetch<{
              shop: { name: string; myshopifyDomain: string };
            }>(
              `query CheckShopifyConnection {
                shop {
                  name
                  myshopifyDomain
                }
              }`,
            ).then((data) => data.shop);
          default:
            return null;
        }
      },
    );

    if (result === null) {
      return Response.json(
        { error: "Invalid action. Use products, orders, overview, or health." },
        { status: 400 },
      );
    }

    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(request);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = postActionSchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json(
      { error: "Invalid Shopify action body." },
      { status: 400 },
    );
  }

  try {
    const result = await withAuthorizedShop(
      user.uid,
      parsedBody.data.shopId,
      async () => {
        switch (parsedBody.data.action) {
          case "updateInventory":
            return updateInventory({
              inventoryItemId: parsedBody.data.inventoryItemId,
              quantity: parsedBody.data.quantity,
            });
          case "deleteProduct":
            return {
              deletedProductId: await deleteProduct(parsedBody.data.id),
            };
          case "toggleStatus": {
            const { product } = await shopifyAdminFetch<{
              product: {
                id: string;
                status: "ACTIVE" | "ARCHIVED" | "DRAFT";
              } | null;
            }>(
              `query GetProductStatus($id: ID!) {
                product(id: $id) {
                  id
                  status
                }
              }`,
              { id: parsedBody.data.id },
            );

            if (!product) {
              throw new ShopAccessError("Product not found.", 404);
            }

            const status = product.status === "ACTIVE" ? "DRAFT" : "ACTIVE";
            return {
              product: await updateProduct({
                id: product.id,
                status,
                publishToOnlineStore: status === "ACTIVE",
              }),
            };
          }
        }
      },
    );

    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
