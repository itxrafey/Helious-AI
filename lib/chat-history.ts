export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  // Persist UI messages without narrowing their SDK-specific shape.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any[];
}

const STORAGE_KEY = "storepilot_chat_sessions";
const PASSWORD_STORAGE_KEY = "shopify-inventory-admin-password";
const NEW_CHAT_TITLE = "New Chat";
const TITLE_LENGTH = 40;

export function formatSessionRelativeTime(
  timestamp: number,
  now = Date.now(),
): string {
  const age = Math.max(0, now - timestamp);
  const minutes = Math.floor(age / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(timestamp));
}

function getStorage(): Storage {
  if (typeof window === "undefined") {
    throw new Error("Chat sessions can only be accessed in a browser.");
  }

  return window.localStorage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isChatSession(value: unknown): value is ChatSession {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.updatedAt === "number" &&
    Number.isFinite(value.updatedAt) &&
    Array.isArray(value.messages)
  );
}

function readSessions(): ChatSession[] {
  const raw = getStorage().getItem(STORAGE_KEY);
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Saved chat sessions contain invalid JSON.");
  }

  if (!Array.isArray(parsed) || !parsed.every(isChatSession)) {
    throw new Error("Saved chat sessions have an invalid format.");
  }

  return parsed;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const password = getStorage().getItem(PASSWORD_STORAGE_KEY);
  if (!password) {
    throw new Error("Admin session is locked.");
  }

  const headers = new Headers(init?.headers);
  headers.set("x-admin-password", password);
  const response = await fetch(path, {
    ...init,
    headers,
    cache: "no-store",
  });

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Chat history returned invalid JSON (${response.status}).`);
  }

  if (response.status === 401) {
    getStorage().removeItem(PASSWORD_STORAGE_KEY);
    window.dispatchEvent(new Event("shopify-admin-password-change"));
  }

  if (!response.ok) {
    const message =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Chat history request failed with HTTP ${response.status}.`;
    throw new Error(message);
  }

  return body as T;
}

function textFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return "";

  const textParts: string[] = [];
  for (const part of parts) {
    if (
      isRecord(part) &&
      part.type === "text" &&
      typeof part.text === "string"
    ) {
      textParts.push(part.text);
    }
  }
  return textParts.join(" ");
}

function getFirstUserPrompt(messages: ChatSession["messages"]): string {
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "user") continue;

    const text =
      typeof message.content === "string"
        ? message.content
        : textFromParts(message.parts) || textFromParts(message.content);
    const prompt = text.replace(/\s+/g, " ").trim();
    if (prompt) return prompt;
  }

  return "";
}

function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return sessions.sort((first, second) => second.updatedAt - first.updatedAt);
}

export async function getAllSessions(): Promise<ChatSession[]> {
  const sessions = await requestJson<ChatSession[]>("/api/chat-sessions");
  const legacySessions = readSessions();
  if (legacySessions.length === 0) return sortSessions(sessions);

  const existingSessionIds = new Set(sessions.map((session) => session.id));
  const sessionsToMigrate = legacySessions.filter(
    (session) => !existingSessionIds.has(session.id),
  );
  if (sessionsToMigrate.length === 0) {
    getStorage().removeItem(STORAGE_KEY);
    return sortSessions(sessions);
  }

  const migratedSessions = await requestJson<ChatSession[]>("/api/chat-sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sessionsToMigrate),
  });
  getStorage().removeItem(STORAGE_KEY);
  return sortSessions(migratedSessions);
}

export async function getSession(id: string): Promise<ChatSession | null> {
  const session = await requestJson<ChatSession | null>(
    `/api/chat-sessions?id=${encodeURIComponent(id)}`,
  );
  return session;
}

export async function saveSession(session: ChatSession): Promise<ChatSession> {
  if (!isChatSession(session)) {
    throw new Error("Cannot save an invalid chat session.");
  }

  const savedSession = { ...session };
  if (savedSession.title === NEW_CHAT_TITLE) {
    const prompt = getFirstUserPrompt(savedSession.messages);
    if (prompt) {
      savedSession.title = prompt.slice(0, TITLE_LENGTH).trimEnd();
    }
  }

  return requestJson<ChatSession>("/api/chat-sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(savedSession),
  });
}

export async function createNewSession(): Promise<ChatSession> {
  const session: ChatSession = {
    id: crypto.randomUUID(),
    title: NEW_CHAT_TITLE,
    updatedAt: Date.now(),
    messages: [],
  };
  return saveSession(session);
}

export async function deleteSession(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>("/api/chat-sessions", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}
