"use client";

import type { UIMessage } from "ai";

export type ChatSession = {
  id: string;
  title: string;
  updatedAt: number;
  messages: UIMessage[];
};

export function createNewSession(): ChatSession {
  return {
    id: crypto.randomUUID(),
    title: "New Chat",
    updatedAt: Date.now(),
    messages: [],
  };
}

export function formatSessionRelativeTime(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 24 * 60 * 60_000) {
    return `${Math.floor(elapsed / (60 * 60_000))}h ago`;
  }
  if (elapsed < 7 * 24 * 60 * 60_000) {
    return `${Math.floor(elapsed / (24 * 60 * 60_000))}d ago`;
  }
  return new Date(timestamp).toLocaleDateString();
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : `Chat history request failed (${response.status}).`,
    );
  }

  return response.json() as Promise<T>;
}

function sessionUrl(shopId: string, id?: string): string {
  const params = new URLSearchParams({ shopId });
  if (id) params.set("id", id);
  return `/api/chat-sessions?${params.toString()}`;
}

export async function getAllSessions(shopId: string): Promise<ChatSession[]> {
  return requestJson<ChatSession[]>(sessionUrl(shopId));
}

export async function getSession(
  id: string,
  shopId: string,
): Promise<ChatSession | null> {
  return requestJson<ChatSession | null>(sessionUrl(shopId, id));
}

export async function saveSession(
  session: ChatSession,
  shopId: string,
): Promise<ChatSession> {
  return requestJson<ChatSession>("/api/chat-sessions", {
    method: "POST",
    body: JSON.stringify({ ...session, shopId }),
  });
}

export async function deleteSession(id: string, shopId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>("/api/chat-sessions", {
    method: "DELETE",
    body: JSON.stringify({ id, shopId }),
  });
}
