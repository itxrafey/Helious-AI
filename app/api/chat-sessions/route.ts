import { z } from "zod";
import { getMongoDatabase } from "@/lib/mongodb";

const chatSessionSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().max(200),
  updatedAt: z.number().finite().nonnegative(),
  messages: z.array(z.unknown()).max(2000),
});

const postBodySchema = z.union([
  chatSessionSchema,
  z.array(chatSessionSchema).min(1).max(100),
]);

const deleteBodySchema = z.object({ id: z.string().min(1).max(100) });

type ChatSession = z.infer<typeof chatSessionSchema>;

function isAuthorized(request: Request): boolean {
  const adminPassword = process.env.ADMIN_CHAT_PASSWORD;
  return Boolean(
    adminPassword &&
      request.headers.get("x-admin-password") === adminPassword,
  );
}

function errorResponse(error: unknown): Response {
  console.error("Chat history MongoDB request failed:", error);
  return Response.json(
    { error: "Could not access chat history in MongoDB." },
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

async function getSessions() {
  const collection = (await getMongoDatabase()).collection<ChatSession>(
    "chat_sessions",
  );
  return collection
    .find({}, { projection: { _id: 0 } })
    .sort({ updatedAt: -1 })
    .toArray();
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const id = new URL(request.url).searchParams.get("id");
    if (id) {
      const session = await (
        await getMongoDatabase()
      )
        .collection<ChatSession>("chat_sessions")
        .findOne({ id }, { projection: { _id: 0 } });
      return Response.json(session);
    }

    return Response.json(await getSessions());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = postBodySchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json({ error: "Invalid chat session data." }, { status: 400 });
  }

  try {
    const collection = (await getMongoDatabase()).collection<ChatSession>(
      "chat_sessions",
    );
    if (Array.isArray(parsedBody.data)) {
      const sessions = parsedBody.data.map(normalizeSession);
      await collection.bulkWrite(
        sessions.map((session) => ({
          updateOne: {
            filter: { id: session.id },
            update: { $set: session },
            upsert: true,
          },
        })),
      );
      return Response.json(await getSessions());
    }

    const session = normalizeSession(parsedBody.data);
    await collection.updateOne(
      { id: session.id },
      { $set: session },
      { upsert: true },
    );
    return Response.json(session);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = deleteBodySchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json({ error: "Invalid chat session ID." }, { status: 400 });
  }

  try {
    const result = await (
      await getMongoDatabase()
    )
      .collection<ChatSession>("chat_sessions")
      .deleteOne({ id: parsedBody.data.id });
    return Response.json({ deleted: result.deletedCount > 0 });
  } catch (error) {
    return errorResponse(error);
  }
}
