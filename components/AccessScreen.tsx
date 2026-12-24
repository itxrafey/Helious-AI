"use client";

import Image from "next/image";
import {
  AlertCircle,
  ArrowRight,
  LoaderCircle,
  Plus,
} from "lucide-react";
import { useState, type FormEvent } from "react";

export type AppUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
};

export type ConnectedShop = {
  id: string;
  domain: string;
};

type AccessScreenProps = {
  user: AppUser | null;
  shops: ConnectedShop[];
  isLoading: boolean;
  isConnecting: boolean;
  error: string;
  onSignIn: () => void;
  onConnectShop: (domain: string) => void;
  onSelectShop: (shopId: string) => void;
};

export default function AccessScreen({
  user,
  shops,
  isLoading,
  isConnecting,
  error,
  onSignIn,
  onConnectShop,
  onSelectShop,
}: AccessScreenProps) {
  const [shopDomain, setShopDomain] = useState("");

  const submitShop = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onConnectShop(shopDomain.trim());
  };

  return (
    <main className="relative flex h-dvh overflow-y-auto bg-[#f4f7f2] px-5 py-10 text-slate-900">
      <div className="pointer-events-none absolute -left-40 -top-36 size-[520px] rounded-full bg-emerald-200/40 blur-[110px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 size-[520px] rounded-full bg-[#eff8e0] blur-[120px]" />
      <section className="relative m-auto w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
        <div className="mb-7 flex justify-center">
          <Image
            src="/helious-ai-logo.png"
            alt="Helious AI"
            width={144}
            height={144}
            priority
            className="size-28 rounded-2xl bg-[#eff8e0] p-1 object-contain"
          />
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center gap-3 py-12 text-sm text-slate-500">
            <LoaderCircle size={18} className="animate-spin" />
            Loading your workspace...
          </div>
        ) : !user ? (
          <>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-700">
              Secure sign-in
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Your store, your workspace.
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Sign in with Google, then authorize the Shopify store you want to manage.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="mt-7 flex h-12 w-full items-center justify-center gap-3 rounded-xl bg-emerald-700 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800"
            >
              Continue with Google
              <ArrowRight size={16} />
            </button>
          </>
        ) : (
          <>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-700">
              Connect a Shopify store
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Welcome{user.displayName ? `, ${user.displayName}` : ""}.
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              {user.email ?? "Signed in"} · Connect your own store securely through Shopify.
            </p>

            {shops.length > 0 ? (
              <div className="mt-6 space-y-2">
                <p className="text-xs font-medium text-slate-700">Your stores</p>
                {shops.map((shop) => (
                  <button
                    key={shop.id}
                    type="button"
                    onClick={() => onSelectShop(shop.id)}
                    className="flex h-12 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 text-left text-sm text-slate-800 transition hover:border-emerald-200 hover:bg-emerald-50/50"
                  >
                    <span className="truncate">{shop.domain}</span>
                    <ArrowRight size={16} className="shrink-0 text-emerald-700" />
                  </button>
                ))}
              </div>
            ) : null}

            <ol className="mt-6 space-y-4">
              <li className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">
                  1
                </span>
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="shop-domain"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Enter your Shopify store domain
                  </label>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">
                    Use the <span className="font-medium text-slate-900">.myshopify.com</span>{" "}
                    address, not your storefront URL. Find it in Shopify admin
                    under Settings → Domains.
                  </p>
                  <form onSubmit={submitShop} className="mt-3 space-y-3">
                    <div className="flex h-12 items-center rounded-xl border border-slate-200 bg-white px-4 transition focus-within:border-emerald-300 focus-within:ring-4 focus-within:ring-emerald-50">
                      <input
                        id="shop-domain"
                        name="shop"
                        type="text"
                        value={shopDomain}
                        onChange={(event) => setShopDomain(event.target.value)}
                        placeholder="your-store.myshopify.com"
                        className="h-full min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                        autoComplete="url"
                        autoCapitalize="none"
                        spellCheck={false}
                        disabled={isConnecting}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!shopDomain.trim() || isConnecting}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isConnecting ? (
                        <LoaderCircle size={16} className="animate-spin" />
                      ) : (
                        <Plus size={16} />
                      )}
                      {isConnecting
                        ? "Preparing secure connection..."
                        : "Continue to Shopify"}
                    </button>
                  </form>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-700">
                  2
                </span>
                <div>
                  <p className="text-xs font-semibold text-slate-700">
                    Review and approve access
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">
                    Shopify will show the requested product, inventory, order,
                    and publishing permissions. Sign in to the correct store
                    and approve to continue.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-700">
                  3
                </span>
                <div>
                  <p className="text-xs font-semibold text-slate-700">
                    Return to Helious AI
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">
                    We securely save the store authorization on our server. You
                    never need to paste an API key, password, or access token here.
                  </p>
                </div>
              </li>
            </ol>

          </>
        )}

        {error ? (
          <p role="alert" className="mt-5 flex items-start gap-2 text-xs leading-5 text-rose-700">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            {error}
          </p>
        ) : null}
      </section>
    </main>
  );
}
