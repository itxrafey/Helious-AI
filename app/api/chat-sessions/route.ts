import { z } from "zod";
import { getAuthenticatedUser, hasSameOrigin } from "@/lib/auth";
import { getMongoDatabase } from "@/lib/mongodb";
import { assertShopMembership, ShopAccessError } from "@/lib/shops";

const shopIdSchema = z.string().uuid();
const chatSessionSchema = z.object({
  id: z.string().uuid(),
  title: z.string().max(200),
  updatedAt: z.number().finite().nonnegative(),
  messages: z.array(z.unknown()).max(2000),
  shopId: shopIdSchema,
});
const deleteBodySchema = z.object({
  id: z.string().uuid(),
  shopId: shopIdSchema,
});

type ChatSession = z.infer<typeof chatSessionSchema> & { userId: string };

function errorResponse(error: unknown): Response {
  if (error instanceof ShopAccessError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  console.error("Could not access chat history:", error);
  return Response.json(
    { error: "Could not access chat history." },
    { status: 500 },
  );
}

function textFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return "";

  return parts
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        "type" in part &&
        part.type === "text" &&
        "text" in part &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join(" ");
}

function normalizeSession(session: ChatSession): ChatSession {
  if (session.title !== "New Chat") return session;

  for (const message of session.messages) {
    if (
      typeof message !== "object" ||
      message === null ||
      !("role" in message) ||
      message.role !== "user"
    ) {
      continue;
    }

    const text =
      ("content" in message && typeof message.content === "string"
        ? message.content
        : "") ||
      ("parts" in message ? textFromParts(message.parts) : "");
    const prompt = text.replace(/\s+/g, " ").trim();
    if (prompt) {
      return { ...session, title: prompt.slice(0, 40).trimEnd() };
    }
  }

  return session;
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const shopIdResult = shopIdSchema.safeParse(url.searchParams.get("shopId"));
  if (!shopIdResult.success) {
    return Response.json({ error: "A valid shopId is required." }, { status: 400 });
  }

  try {
    await assertShopMembership(user.uid, shopIdResult.data);
    const collection = (await getMongoDatabase()).collection<ChatSession>(
      "chat_sessions",
    );
    const id = url.searchParams.get("id");
    const filter = {
      userId: user.uid,
      shopId: shopIdResult.data,
      ...(id ? { id } : {}),
    };

    if (id) {
      const session = await collection.findOne(filter, {
        projection: { _id: 0, userId: 0 },
      });
      return Response.json(session, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const sessions = await collection
      .find(filter, { projection: { _id: 0, userId: 0 } })
      .sort({ updatedAt: -1 })
      .toArray();
    return Response.json(sessions, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(request);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = chatSessionSchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json({ error: "Invalid chat session data." }, { status: 400 });
  }

  try {
    await assertShopMembership(user.uid, parsedBody.data.shopId);
    const session = normalizeSession({
      ...parsedBody.data,
      userId: user.uid,
      updatedAt: Date.now(),
    });
    await (await getMongoDatabase())
      .collection<ChatSession>("chat_sessions")
      .updateOne(
        {
          id: session.id,
          userId: user.uid,
          shopId: session.shopId,
        },
        { $set: session },
        { upsert: true },
      );

    const responseSession = {
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt,
      messages: session.messages,
    };
    return Response.json(responseSession, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(request);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = deleteBodySchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json({ error: "Invalid chat session request." }, { status: 400 });
  }

  try {
    await assertShopMembership(user.uid, parsedBody.data.shopId);
    const result = await (await getMongoDatabase())
      .collection<ChatSession>("chat_sessions")
      .deleteOne({
        id: parsedBody.data.id,
        userId: user.uid,
        shopId: parsedBody.data.shopId,
      });
    return Response.json({ deleted: result.deletedCount > 0 });
  } catch (error) {
    return errorResponse(error);
  }
}
