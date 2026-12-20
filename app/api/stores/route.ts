import { getAuthenticatedUser } from "@/lib/auth";
import { listUserShops } from "@/lib/shops";

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const shops = await listUserShops(user.uid);
    return Response.json({ shops }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not load connected Shopify stores:", error);
    return Response.json(
      { error: "Could not load connected Shopify stores." },
      { status: 500 },
    );
  }
}
