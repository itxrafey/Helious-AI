import { z } from "zod";
import { getAuthenticatedUser, hasSameOrigin } from "@/lib/auth";
import { getMongoDatabase } from "@/lib/mongodb";
import { isNextPrerenderInterruption } from "@/lib/next-prerender";

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
});

export async function PATCH(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsedBody = profileSchema.safeParse(body);
  if (!parsedBody.success) {
    return Response.json(
      { error: "Display name must be between 1 and 80 characters." },
      { status: 400 },
    );
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to update your profile." },
        { status: 401 },
      );
    }

    const now = new Date();
    await (await getMongoDatabase()).collection("accounts").updateOne(
      { userId: user.uid },
      {
        $set: {
          displayName: parsedBody.data.displayName,
          updatedAt: now,
        },
        $setOnInsert: {
          userId: user.uid,
          email: user.email,
          createdAt: now,
        },
      },
      { upsert: true },
    );

    return Response.json(
      { user: { ...user, displayName: parsedBody.data.displayName } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isNextPrerenderInterruption(error)) throw error;
    console.error("Could not update account profile:", error);
    return Response.json(
      { error: "Could not save your profile. Please try again." },
      { status: 500 },
    );
  }
}
