import { MongoClient } from "mongodb";

declare global {
  var shopifyStoreMongoClientPromise: Promise<MongoClient> | undefined;
}

function getMongoClientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("Missing MONGODB_URI environment variable.");
  }

  if (!globalThis.shopifyStoreMongoClientPromise) {
    globalThis.shopifyStoreMongoClientPromise = new MongoClient(uri).connect();
  }

  return globalThis.shopifyStoreMongoClientPromise;
}

export async function getMongoDatabase() {
  return (await getMongoClientPromise()).db("shopifystore_ai");
}
