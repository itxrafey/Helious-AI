import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function getEncryptionKey(): Buffer {
  const rawKey = process.env.SHOPIFY_TOKEN_ENCRYPTION_KEY;
  if (!rawKey) {
    throw new Error("Missing SHOPIFY_TOKEN_ENCRYPTION_KEY environment variable.");
  }

  let key: Buffer;
  try {
    key = Buffer.from(rawKey, "base64");
  } catch {
    throw new Error("SHOPIFY_TOKEN_ENCRYPTION_KEY must be base64-encoded.");
  }

  if (key.length !== 32) {
    throw new Error("SHOPIFY_TOKEN_ENCRYPTION_KEY must decode to 32 bytes.");
  }

  return key;
}

export function encryptShopifyToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptShopifyToken(encryptedToken: string): string {
  const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] =
    encryptedToken.split(".");
  if (
    version !== "v1" ||
    !encodedIv ||
    !encodedTag ||
    !encodedCiphertext ||
    extra.length > 0
  ) {
    throw new Error("Stored Shopify token has an unsupported format.");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(encodedIv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(encodedTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error(
      "Could not decrypt a Shopify token. Check the configured encryption key.",
    );
  }
}
