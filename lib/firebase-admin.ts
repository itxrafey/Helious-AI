import "server-only";

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function getFirebaseAdminApp() {
  const existingApp = getApps()[0];
  if (existingApp) return existingApp;

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawServiceAccount) {
    throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON environment variable.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawServiceAccount);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON must be valid JSON.");
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("project_id" in parsed) ||
    typeof parsed.project_id !== "string" ||
    !("client_email" in parsed) ||
    typeof parsed.client_email !== "string" ||
    !("private_key" in parsed) ||
    typeof parsed.private_key !== "string"
  ) {
    throw new Error("Firebase service account JSON is missing required fields.");
  }

  return initializeApp({
    credential: cert({
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key.replace(/\\n/g, "\n"),
    }),
  });
}

export function getFirebaseAdminAuth() {
  return getAuth(getFirebaseAdminApp());
}
