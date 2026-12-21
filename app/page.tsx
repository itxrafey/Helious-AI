"use client";

import { AnimatePresence, motion } from "framer-motion";
import AppShell, {
  type DashboardTab,
  type ShopifyConnectionStatus,
} from "@/components/AppShell";
import ChatView from "@/components/ChatView";
import {
  CatalogView,
  InventoryView,
  OrdersView,
} from "@/components/StoreViews";
import {
  createNewSession,
  deleteSession,
  getAllSessions,
  getSession,
  saveSession,
  type ChatSession,
} from "@/lib/chat-history";
import AccessScreen, {
  type AppUser,
  type ConnectedShop,
} from "@/components/AccessScreen";
import ProfileView from "@/components/ProfileView";
import ToastViewport, {
  type ToastNotification,
} from "@/components/ToastViewport";
import type { UIMessage } from "ai";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from "@/lib/firebase-client";
import type {
  ShopifyOrder,
  ShopifyProduct,
  ShopifyStoreOverview,
} from "@/lib/shopify-admin";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

async function readApiResponse(
  response: Response,
  endpoint: string,
): Promise<Record<string, unknown>> {
  const responseText = await response.text();
  if (!responseText.trim()) {
    throw new Error(
      `${endpoint} returned an empty response (HTTP ${response.status}). Check the server logs.`,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(responseText);
  } catch {
    throw new Error(
      `${endpoint} returned an invalid response (HTTP ${response.status}). Check the server logs.`,
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error(
      `${endpoint} returned an unexpected response (HTTP ${response.status}).`,
    );
  }

  return body as Record<string, unknown>;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat().format(value);
}

function statusLabel(status: string | null | undefined) {
  if (!status) return "Unknown";
  return status
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export default function Home() {
  const [authUser, setAuthUser] = useState<AppUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authActionBusy, setAuthActionBusy] = useState(false);
  const [shopConnectBusy, setShopConnectBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [shops, setShops] = useState<ConnectedShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState("");
  const [accessScreenOpen, setAccessScreenOpen] = useState(false);
  const [prefillPrompt, setPrefillPrompt] = useState("");
  const [assistantMessageCount, setAssistantMessageCount] = useState(0);
  const [activeTab, setActiveTab] = useState<DashboardTab>("assistant");
  const [products, setProducts] = useState<ShopifyProduct[]>([]);
  const [overview, setOverview] = useState<ShopifyStoreOverview | null>(null);
  const [orders, setOrders] = useState<ShopifyOrder[]>([]);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [chatSession, setChatSession] = useState<ChatSession | null>(null);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const activeChatSessionRef = useRef<ChatSession | null>(null);
  const chatSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [shopifyConnectionStatus, setShopifyConnectionStatus] =
    useState<ShopifyConnectionStatus>("checking");
  const [shopDomain, setShopDomain] = useState("");
  const selectedShop = shops.find((shop) => shop.id === selectedShopId);
  const isUnlocked = Boolean(authUser && selectedShop && !accessScreenOpen);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (kind: ToastNotification["kind"], message: string) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind,
        message,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 4000);
    },
    [],
  );

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        const body = await readApiResponse(response, "/api/auth/session");
        if (!response.ok) {
          throw new Error(
            typeof body.error === "string"
              ? body.error
              : "Could not verify your sign-in.",
          );
        }

        const user = body.user as AppUser | null;
        if (cancelled) return;
        setAuthUser(user);
        if (!user) return;

        const shopsResponse = await fetch("/api/stores", { cache: "no-store" });
        const shopsBody = await readApiResponse(shopsResponse, "/api/stores");
        if (!shopsResponse.ok) {
          throw new Error(
            typeof shopsBody.error === "string"
              ? shopsBody.error
              : "Could not load connected stores.",
          );
        }
        const connectedShops = shopsBody.shops as ConnectedShop[];
        if (cancelled) return;
        setShops(connectedShops);

        const params = new URLSearchParams(window.location.search);
        const callbackShopId = params.get("shopId");
        const selected = connectedShops.find(
          (shop) => shop.id === callbackShopId,
        );
        setSelectedShopId(selected?.id ?? connectedShops[0]?.id ?? "");
        if (params.get("shopConnection") === "error") {
          const reason = params.get("reason");
          const reasonMessages: Record<string, string> = {
            invalid_callback:
              "Shopify’s authorization response could not be verified. Start the connection again.",
            expired_authorization:
              "This Shopify authorization expired. Start the connection again.",
            token_exchange_failed:
              "Shopify did not issue an access token. Check the Shopify app credentials, callback URL, and requested permissions.",
            authorization_failed:
              "The store authorization could not be saved. Check the server’s MongoDB and token-encryption configuration.",
          };
          setAuthError(
            reasonMessages[reason ?? ""] ??
              "Shopify could not complete authorization. Please try again.",
          );
        } else if (params.get("shopConnection") === "connected") {
          showToast("success", "Shopify store connected successfully.");
        }
        if (params.has("shopConnection") || params.has("shopId")) {
          window.history.replaceState({}, "", window.location.pathname);
        }
      } catch (error) {
        if (!cancelled) setAuthError(errorMessage(error));
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    if (!isUnlocked || !selectedShopId) {
      activeChatSessionRef.current = null;
      return;
    }

    let cancelled = false;
    void (async () => {
      let sessions = await getAllSessions(selectedShopId);
      if (sessions.length === 0) {
        sessions = [await createNewSession()];
      }
      if (cancelled) return;

      const session = sessions[0];
      activeChatSessionRef.current = session;
      setChatSessions(sessions);
      setChatSession(session);
    })().catch((error: unknown) => {
      if (cancelled) return;
      activeChatSessionRef.current = null;
      setChatSessions([]);
      setChatSession(null);
      showToast("error", `Unable to load saved chat history: ${errorMessage(error)}`);
    });

    return () => {
      cancelled = true;
    };
  }, [isUnlocked, selectedShopId, showToast]);

  const updateChatMessages = useCallback(
    (sessionId: string, messages: UIMessage[]) => {
      const session = activeChatSessionRef.current;
      if (!session || session.id !== sessionId) return;

      const updatedSession: ChatSession = {
        ...session,
        messages,
        updatedAt: Date.now(),
      };

      activeChatSessionRef.current = updatedSession;
      setChatSession(updatedSession);
      setChatSessions((current) =>
        [updatedSession, ...current.filter((item) => item.id !== sessionId)].sort(
          (first, second) => second.updatedAt - first.updatedAt,
        ),
      );

      const saveOperation = chatSaveQueueRef.current.then(async () => {
        if (!selectedShopId) return;
        const savedSession = await saveSession(updatedSession, selectedShopId);
        const sessions = await getAllSessions(selectedShopId);
        setChatSessions(sessions);
        if (
          activeChatSessionRef.current?.id === sessionId &&
          activeChatSessionRef.current.updatedAt === updatedSession.updatedAt
        ) {
          activeChatSessionRef.current = savedSession;
          setChatSession(savedSession);
        }
      });
      chatSaveQueueRef.current = saveOperation.catch((error: unknown) => {
        showToast("error", `Unable to save chat history: ${errorMessage(error)}`);
      });
    },
    [selectedShopId, showToast],
  );

  const activeChatSessionId = chatSession?.id;
  const handleChatMessagesUpdated = useCallback(
    (messages: UIMessage[]) => {
      if (activeChatSessionId) {
        updateChatMessages(activeChatSessionId, messages);
      }
    },
    [activeChatSessionId, updateChatMessages],
  );

  const startNewChat = useCallback(async () => {
    if (!selectedShopId) return;
    try {
      const session = await createNewSession();
      activeChatSessionRef.current = session;
      setChatSessions((current) => [session, ...current]);
      setChatSession(session);
      setActiveTab("assistant");
    } catch (error) {
      showToast("error", `Unable to create a new chat: ${errorMessage(error)}`);
    }
  }, [selectedShopId, showToast]);

  const selectChatSession = useCallback(
    async (id: string) => {
      if (!selectedShopId) return;
      try {
        const session = await getSession(id, selectedShopId);
        if (!session) {
          setChatSessions(await getAllSessions(selectedShopId));
          showToast("error", "That saved conversation is no longer available.");
          return;
        }

        activeChatSessionRef.current = session;
        setChatSessions(await getAllSessions(selectedShopId));
        setChatSession(session);
        setActiveTab("assistant");
      } catch (error) {
        showToast("error", `Unable to load that conversation: ${errorMessage(error)}`);
      }
    },
    [selectedShopId, showToast],
  );

  const removeChatSession = useCallback(
    async (id: string) => {
      if (!selectedShopId) return;
      try {
        const session = await getSession(id, selectedShopId);
        if (!session) {
          setChatSessions(await getAllSessions(selectedShopId));
          return;
        }

        if (
          !window.confirm(
            `Delete "${session.title || "New Chat"}"? This cannot be undone.`,
          )
        ) {
          return;
        }

        await deleteSession(id, selectedShopId);
        let sessions = await getAllSessions(selectedShopId);

        if (activeChatSessionRef.current?.id === id) {
          const nextSession =
            sessions[0] ?? (await createNewSession());
          activeChatSessionRef.current = nextSession;
          setChatSession(nextSession);
          if (sessions.length === 0) sessions = [nextSession];
        }

        setChatSessions(sessions);
      } catch (error) {
        showToast("error", `Unable to delete that conversation: ${errorMessage(error)}`);
      }
    },
    [selectedShopId, showToast],
  );

  const resetAuthorization = useCallback(
    (showError = false) => {
      void fetch("/api/auth/session", { method: "DELETE" });
      if (isFirebaseClientConfigured()) {
        void signOut(getFirebaseClientAuth()).catch((error: unknown) =>
          console.error("Could not sign out from Firebase:", error),
        );
      }
      setAuthUser(null);
      setShops([]);
      setSelectedShopId("");
      dismissToast();
      activeChatSessionRef.current = null;
      setChatSessions([]);
      setChatSession(null);
      setAssistantMessageCount(0);
      setAccessScreenOpen(false);
      setAuthError(showError ? "Your session expired. Please sign in again." : "");
    },
    [dismissToast],
  );

  const requestJson = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = await fetch(path, {
        ...init,
        cache: "no-store",
      });

      if (response.status === 401) {
        resetAuthorization(true);
        throw new Error("Your session expired. Please sign in again.");
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error(`The Shopify API returned invalid JSON (${response.status}).`);
      }

      if (!response.ok) {
        const message =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : `Shopify request failed with HTTP ${response.status}.`;
        throw new Error(message);
      }

      return body as T;
    },
    [resetAuthorization],
  );

  const saveProfile = async (displayName: string): Promise<AppUser> => {
    const result = await requestJson<{ user: AppUser }>("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName }),
    });
    setAuthUser(result.user);
    return result.user;
  };

  const shopApiPath = useCallback(
    (path: string) => {
      if (!selectedShopId) throw new Error("Select a connected Shopify store.");
      const separator = path.includes("?") ? "&" : "?";
      return `${path}${separator}shopId=${encodeURIComponent(selectedShopId)}`;
    },
    [selectedShopId],
  );

  const refreshProducts = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const result = await requestJson<ShopifyProduct[]>(
        shopApiPath("/api/shopify?action=products"),
      );
      setProducts(result);
      return result;
    } finally {
      setCatalogLoading(false);
    }
  }, [requestJson, shopApiPath]);

  const refreshOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const result = await requestJson<ShopifyStoreOverview>(
        shopApiPath("/api/shopify?action=overview"),
      );
      setOverview(result);
      return result;
    } finally {
      setOverviewLoading(false);
    }
  }, [requestJson, shopApiPath]);

  const refreshOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const result = await requestJson<ShopifyOrder[]>(
        shopApiPath("/api/shopify?action=orders"),
      );
      setOrders(result);
      return result;
    } finally {
      setOrdersLoading(false);
    }
  }, [requestJson, shopApiPath]);

  const refreshShopifyConnection = useCallback(async () => {
    setShopifyConnectionStatus("checking");
    try {
      const shop = await requestJson<{
        name: string;
        myshopifyDomain: string;
      }>(shopApiPath("/api/shopify?action=health"));
      setShopDomain(shop.myshopifyDomain);
      setShopifyConnectionStatus("connected");
    } catch (error) {
      setShopifyConnectionStatus("disconnected");
      throw error;
    }
  }, [requestJson, shopApiPath]);

  const refreshAllData = useCallback(async () => {
    setRefreshing(true);
    const results = await Promise.allSettled([
      refreshShopifyConnection(),
      refreshProducts(),
      refreshOverview(),
      refreshOrders(),
    ]);
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure) {
      showToast("error", errorMessage(failure.reason));
    }
    setRefreshing(false);
  }, [
    refreshOrders,
    refreshOverview,
    refreshProducts,
    refreshShopifyConnection,
    showToast,
  ]);

  const consumePrefillPrompt = useCallback(() => {
    setPrefillPrompt("");
  }, []);

  const recordUserMessage = useCallback(() => {
    setAssistantMessageCount((count) => count + 1);
  }, []);

  const handleChatMutation = useCallback(
    ({ label, failed }: { label: string; failed: boolean }) => {
      showToast(failed ? "error" : "success", label);
    },
    [showToast],
  );

  useEffect(() => {
    if (!isUnlocked) return;
    const timer = window.setTimeout(() => {
      void refreshAllData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isUnlocked, refreshAllData]);

  const signIn = async () => {
    setAuthActionBusy(true);
    setAuthError("");
    try {
      if (!isFirebaseClientConfigured()) {
        throw new Error("Google sign-in is not configured for this deployment.");
      }

      const auth = getFirebaseClientAuth();
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      const idToken = await credential.user.getIdToken();
      const response = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      const body = await readApiResponse(response, "/api/auth/session");
      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : "Could not create a secure session.",
        );
      }

      setAuthUser(body.user as AppUser);
      const shopsResponse = await fetch("/api/stores", { cache: "no-store" });
      const shopsBody = await readApiResponse(shopsResponse, "/api/stores");
      if (!shopsResponse.ok) {
        throw new Error(
          typeof shopsBody.error === "string"
            ? shopsBody.error
            : "Could not load connected stores.",
        );
      }
      const connectedShops = shopsBody.shops as ConnectedShop[];
      setShops(connectedShops);
      setSelectedShopId(connectedShops[0]?.id ?? "");
      setAccessScreenOpen(false);
    } catch (error) {
      setAuthError(errorMessage(error));
    } finally {
      setAuthActionBusy(false);
    }
  };

  const connectShop = async (domain: string) => {
    const normalizedDomain = domain
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(normalizedDomain)) {
      setAuthError("Enter your Shopify store's *.myshopify.com domain.");
      return;
    }

    setShopConnectBusy(true);
    setAuthError("");
    try {
      const response = await fetch("/api/shopify/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop: normalizedDomain }),
        cache: "no-store",
      });
      const body = await readApiResponse(response, "/api/shopify/connect");
      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : "Could not prepare Shopify authorization.",
        );
      }

      if (typeof body.authorizationUrl !== "string") {
        throw new Error("The server returned an invalid Shopify authorization URL.");
      }
      const authorizationUrl = new URL(body.authorizationUrl);
      if (
        authorizationUrl.protocol !== "https:" ||
        !/^[a-z0-9-]+\.myshopify\.com$/i.test(authorizationUrl.hostname) ||
        authorizationUrl.pathname !== "/admin/oauth/authorize"
      ) {
        throw new Error("The server returned an unsafe Shopify authorization URL.");
      }

      const currentWindow = window;
      const topWindow = currentWindow.top;
      if (topWindow && topWindow !== currentWindow) {
        topWindow.location.href = authorizationUrl.toString();
      } else {
        currentWindow.location.assign(authorizationUrl.toString());
      }
    } catch (error) {
      setAuthError(errorMessage(error));
      setShopConnectBusy(false);
    }
  };

  const selectShop = (shopId: string) => {
    setSelectedShopId(shopId);
    setAccessScreenOpen(false);
    activeChatSessionRef.current = null;
    setChatSessions([]);
    setChatSession(null);
    setProducts([]);
    setOrders([]);
    setOverview(null);
    setQuantityDrafts({});
    setShopDomain("");
    setShopifyConnectionStatus("checking");
    setAssistantMessageCount(0);
  };

  const runRefresh = async (
    loader: () => Promise<unknown>,
    successMessage?: string,
  ) => {
    try {
      await loader();
      if (successMessage) showToast("success", successMessage);
    } catch (error) {
      showToast("error", errorMessage(error));
    }
  };

  const toggleProductStatus = async (product: ShopifyProduct) => {
    setPendingAction(product.id);
    try {
      const result = await requestJson<{ product: ShopifyProduct }>(
        "/api/shopify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "toggleStatus",
            id: product.id,
            shopId: selectedShopId,
          }),
        },
      );
      setProducts((current) =>
        current.map((item) =>
          item.id === product.id ? result.product : item,
        ),
      );
      showToast(
        "success",
        `${result.product.title} set to ${statusLabel(result.product.status)}.`,
      );
      await refreshAllData();
    } catch (error) {
      showToast("error", errorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const removeProduct = async (product: ShopifyProduct) => {
    setPendingAction(product.id);
    try {
      await requestJson<{ deletedProductId: string }>("/api/shopify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "deleteProduct",
          id: product.id,
          shopId: selectedShopId,
        }),
      });
      setProducts((current) => current.filter((item) => item.id !== product.id));
      showToast("success", `${product.title} deleted.`);
      await refreshAllData();
    } catch (error) {
      showToast("error", errorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const saveInventory = async (
    product: ShopifyProduct,
    variant: ShopifyProduct["variants"]["nodes"][number],
    quantityValue: string,
  ) => {
    const quantity = Number(quantityValue);
    if (!Number.isInteger(quantity) || quantity < 0) {
      showToast("error", "Inventory quantity must be a whole number of zero or more.");
      return;
    }

    setPendingAction(variant.id);
    try {
      const result = await requestJson<{ quantityChange: number }>(
        "/api/shopify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "updateInventory",
            inventoryItemId: variant.inventoryItem.id,
            quantity,
            shopId: selectedShopId,
          }),
        },
      );
      setProducts((current) =>
        current.map((item) =>
          item.id === product.id
            ? {
                ...item,
                totalInventory: item.totalInventory + result.quantityChange,
                variants: {
                  ...item.variants,
                  nodes: item.variants.nodes.map((itemVariant) =>
                    itemVariant.id === variant.id
                      ? {
                          ...itemVariant,
                          inventoryQuantity:
                            itemVariant.inventoryQuantity +
                            result.quantityChange,
                        }
                      : itemVariant,
                  ),
                },
              }
            : item,
        ),
      );
      setQuantityDrafts((current) => {
        const updated = { ...current };
        delete updated[variant.id];
        return updated;
      });
      showToast(
        "success",
        `${product.title} · ${variant.title} stock set to ${quantity}.`,
      );
      try {
        await refreshOverview();
      } catch (error) {
        showToast(
          "error",
          `Stock was saved, but the store overview could not refresh: ${errorMessage(error)}`,
        );
      }
    } catch (error) {
      showToast("error", errorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const startEditWithAI = (product: ShopifyProduct) => {
    setPrefillPrompt(`Edit product ${product.title}: `);
    setActiveTab("assistant");
  };

  const productVariantCount = products.reduce(
    (total, product) => total + product.variants.nodes.length,
    0,
  );
  const navCounts: Record<DashboardTab, string | null> = {
    assistant: String(assistantMessageCount),
    products: formatNumber(overview?.productCount ?? products.length),
    inventory: formatNumber(productVariantCount),
    orders: formatNumber(orders.length),
    profile: null,
  };
  if (authLoading || !authUser || !selectedShop || accessScreenOpen) {
    return (
      <AccessScreen
        user={authUser}
        shops={shops}
        isLoading={authLoading || authActionBusy}
        isConnecting={shopConnectBusy}
        error={authError}
        onSignIn={() => void signIn()}
        onConnectShop={connectShop}
        onSelectShop={selectShop}
      />
    );
  }

  return (
    <>
      <AppShell
        activeTab={activeTab}
        counts={navCounts}
        connectionStatus={shopifyConnectionStatus}
        storeDomain={shopDomain}
        shops={shops}
        selectedShopId={selectedShopId}
        sessions={chatSessions}
        activeSessionId={chatSession?.id ?? null}
        onNavigate={setActiveTab}
        onNewChat={startNewChat}
        onSelectSession={selectChatSession}
        onDeleteSession={removeChatSession}
        onSelectShop={selectShop}
        onConnectShop={() => {
          setAuthError("");
          setAccessScreenOpen(true);
        }}
      >
        {chatSession ? (
          <ChatView
            key={chatSession.id}
            isActive={activeTab === "assistant"}
            sessionId={chatSession.id}
            shopId={selectedShopId}
            initialMessages={chatSession.messages}
            onMessagesUpdated={handleChatMessagesUpdated}
            prefillPrompt={prefillPrompt}
            onPrefillConsumed={consumePrefillPrompt}
            onError={(message) => showToast("error", message)}
            onMutation={handleChatMutation}
            onRefreshStoreData={refreshAllData}
            onUnauthorized={resetAuthorization}
            onUserMessageSent={recordUserMessage}
          />
        ) : activeTab === "assistant" ? (
          <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-slate-500">
            Loading saved conversation...
          </div>
        ) : null}
        <AnimatePresence mode="wait" initial={false}>
          {activeTab !== "assistant" ? (
            <motion.div
              key={activeTab}
              className="mx-auto w-full max-w-[1500px] px-4 py-5 sm:px-7 sm:py-7 lg:px-9"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.18 }}
            >
                {activeTab === "products" ? (
                  <CatalogView
                    products={products}
                    loading={catalogLoading}
                    pendingAction={pendingAction}
                    onRefresh={() =>
                      void runRefresh(refreshProducts, "Catalog refreshed.")
                    }
                    onToggleStatus={(product) =>
                      void toggleProductStatus(product)
                    }
                    onEdit={startEditWithAI}
                    onDelete={(product) => void removeProduct(product)}
                  />
                ) : activeTab === "inventory" ? (
                  <InventoryView
                    products={products}
                    loading={catalogLoading}
                    pendingAction={pendingAction}
                    quantityDrafts={quantityDrafts}
                    onRefresh={() =>
                      void runRefresh(refreshProducts, "Inventory refreshed.")
                    }
                    onQuantityChange={(variantId, value) =>
                      setQuantityDrafts((current) => ({
                        ...current,
                        [variantId]: value,
                      }))
                    }
                    onStep={(_product, variant, amount) =>
                      setQuantityDrafts((currentDrafts) => {
                        const value = Number(
                          currentDrafts[variant.id] ??
                            variant.inventoryQuantity,
                        );
                        const base = Number.isInteger(value)
                          ? value
                          : variant.inventoryQuantity;
                        return {
                          ...currentDrafts,
                          [variant.id]: String(Math.max(0, base + amount)),
                        };
                      })
                    }
                    onSave={(product, variant, quantity) =>
                      void saveInventory(product, variant, quantity)
                    }
                  />
                ) : activeTab === "orders" ? (
                  <OrdersView
                    overview={overview}
                    orders={orders}
                    overviewLoading={overviewLoading}
                    ordersLoading={ordersLoading}
                    refreshing={refreshing}
                    onRefresh={() =>
                      void runRefresh(
                        async () => {
                          await Promise.all([
                            refreshOverview(),
                            refreshOrders(),
                          ]);
                        },
                        "Store insights refreshed.",
                      )
                    }
                  />
                ) : activeTab === "profile" ? (
                  <ProfileView
                    user={authUser}
                    shops={shops}
                    onSave={saveProfile}
                    onSignOut={() => resetAuthorization()}
                  />
                ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </AppShell>
      <ToastViewport toast={toast} onDismiss={dismissToast} />
    </>
  );
}
