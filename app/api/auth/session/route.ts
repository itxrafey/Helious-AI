import { z } from "zod";
import { getFirebaseAdminAuth } from "@/lib/firebase-admin";
import {
  clearSessionCookieHeader,
  getAuthenticatedUser,
  hasSameOrigin,
  SESSION_MAX_AGE_SECONDS,
  sessionCookieHeader,
} from "@/lib/auth";
import { getMongoDatabase } from "@/lib/mongodb";
import { isNextPrerenderInterruption } from "@/lib/next-prerender";

const signInSchema = z.object({ idToken: z.string().min(1) });

function configurationError(error: unknown): Response {
  if (isNextPrerenderInterruption(error)) throw error;
  console.error("Firebase session configuration failed:", error);
  return Response.json(
    { error: "Authentication is not configured on the server." },
    { status: 503 },
  );
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { user: null },
        { headers: { "Set-Cookie": clearSessionCookieHeader() } },
      );
    }

    const account = await (await getMongoDatabase())
      .collection<{ displayName?: string | null }>("accounts")
      .findOne(
        { userId: user.uid },
        { projection: { displayName: 1 } },
      );
    const displayName =
      typeof account?.displayName === "string" &&
      account.displayName.trim()
        ? account.displayName
        : user.displayName;

    return Response.json(
      { user: { ...user, displayName } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return configurationError(error);
  }
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = signInSchema.safeParse(requestBody);
  if (!parsedBody.success) {
    return Response.json({ error: "A Firebase ID token is required." }, { status: 400 });
  }

  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(
      parsedBody.data.idToken,
      true,
    );
    if (decoded.email_verified !== true) {
      return Response.json(
        { error: "Verify your Google account email before continuing." },
        { status: 403 },
      );
    }

    const user = {
      uid: decoded.uid,
      email: typeof decoded.email === "string" ? decoded.email : null,
      displayName: typeof decoded.name === "string" ? decoded.name : null,
    };
    const now = new Date();
    const accounts = (await getMongoDatabase()).collection<{
      displayName?: string | null;
    }>("accounts");
    await accounts.updateOne(
      { userId: user.uid },
      {
        $set: { email: user.email, updatedAt: now },
        $setOnInsert: {
          userId: user.uid,
          displayName: user.displayName,
          createdAt: now,
        },
      },
      { upsert: true },
    );
    const account = await accounts.findOne(
      { userId: user.uid },
      { projection: { displayName: 1 } },
    );
    const displayName =
      typeof account?.displayName === "string" &&
      account.displayName.trim()
        ? account.displayName
        : user.displayName;

    const sessionCookie = await getFirebaseAdminAuth().createSessionCookie(
      parsedBody.data.idToken,
      { expiresIn: SESSION_MAX_AGE_SECONDS * 1000 },
    );

    return Response.json(
      { user: { ...user, displayName } },
      {
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie": sessionCookieHeader(
            sessionCookie,
            SESSION_MAX_AGE_SECONDS,
          ),
        },
      },
    );
  } catch (error) {
    return configurationError(error);
  }
}

export async function DELETE(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": clearSessionCookieHeader() } },
  );
}
