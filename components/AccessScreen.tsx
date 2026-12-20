"use client";

import Image from "next/image";
import {
  AlertCircle,
  ArrowRight,
  LoaderCircle,
  LogOut,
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
  onSignOut: () => void;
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
  onSignOut,
}: AccessScreenProps) {
  const [shopDomain, setShopDomain] = useState("");

  const submitShop = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onConnectShop(shopDomain.trim());
  };

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#101b15] px-5 py-10 text-white">
      <div className="pointer-events-none absolute -left-40 -top-36 size-[520px] rounded-full bg-[#1e5636]/30 blur-[110px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 size-[520px] rounded-full bg-[#97bd61]/10 blur-[120px]" />
      <section className="relative w-full max-w-[460px] rounded-[28px] border border-white/10 bg-white/[0.06] p-7 shadow-[0_30px_90px_rgba(0,0,0,0.3)] backdrop-blur-xl sm:p-9">
        <div className="mb-7 flex justify-center">
          <Image
            src="/helious-ai-logo.png"
            alt="Helious AI"
            width={144}
            height={144}
            priority
            className="size-36 rounded-2xl bg-white p-1 object-contain shadow-lg shadow-black/20"
          />
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center gap-3 py-12 text-sm text-[#c5d0c8]">
            <LoaderCircle size={18} className="animate-spin" />
            Loading your workspace...
          </div>
        ) : !user ? (
          <>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#a5ce71]">
              Secure sign-in
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Your store, your workspace.
            </h1>
            <p className="mt-2 text-sm leading-6 text-[#a6b5aa]">
              Sign in with Google, then authorize the Shopify store you want to manage.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="mt-7 flex h-12 w-full items-center justify-center gap-3 rounded-xl bg-[#a5ce71] text-sm font-semibold text-[#17261b] transition hover:bg-[#b4dc80]"
            >
              Continue with Google
              <ArrowRight size={16} />
            </button>
          </>
        ) : (
          <>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#a5ce71]">
              Connect a Shopify store
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Welcome{user.displayName ? `, ${user.displayName}` : ""}.
            </h1>
            <p className="mt-2 text-sm leading-6 text-[#a6b5aa]">
              {user.email ?? "Signed in"} · Connect your own store securely through Shopify.
            </p>

            {shops.length > 0 ? (
              <div className="mt-6 space-y-2">
                <p className="text-xs font-medium text-[#d3ddd5]">Your stores</p>
                {shops.map((shop) => (
                  <button
                    key={shop.id}
                    type="button"
                    onClick={() => onSelectShop(shop.id)}
                    className="flex h-12 w-full items-center justify-between rounded-xl border border-white/10 bg-[#0c1510]/70 px-4 text-left text-sm transition hover:border-[#a5ce71]/50 hover:bg-[#0c1510]"
                  >
                    <span className="truncate">{shop.domain}</span>
                    <ArrowRight size={16} className="shrink-0 text-[#a5ce71]" />
                  </button>
                ))}
              </div>
            ) : null}

            <ol className="mt-6 space-y-4">
              <li className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#a5ce71] text-xs font-bold text-[#17261b]">
                  1
                </span>
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="shop-domain"
                    className="block text-xs font-semibold text-[#d3ddd5]"
                  >
                    Enter your Shopify store domain
                  </label>
                  <p className="mt-1 text-[11px] leading-5 text-[#a6b5aa]">
                    Use the <span className="font-medium text-white">.myshopify.com</span>{" "}
                    address, not your storefront URL. Find it in Shopify admin
                    under Settings → Domains.
                  </p>
                  <form onSubmit={submitShop} className="mt-3 space-y-3">
                    <div className="flex h-12 items-center rounded-xl border border-white/10 bg-[#0c1510]/70 px-4 transition focus-within:border-[#a5ce71]/60 focus-within:ring-4 focus-within:ring-[#a5ce71]/10">
                      <input
                        id="shop-domain"
                        name="shop"
                        type="text"
                        value={shopDomain}
                        onChange={(event) => setShopDomain(event.target.value)}
                        placeholder="your-store.myshopify.com"
                        className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-[#67786c]"
                        autoComplete="url"
                        autoCapitalize="none"
                        spellCheck={false}
                        disabled={isConnecting}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!shopDomain.trim() || isConnecting}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#a5ce71]/30 bg-[#a5ce71]/10 text-sm font-semibold text-[#c4e59b] transition hover:bg-[#a5ce71]/20 disabled:cursor-not-allowed disabled:opacity-50"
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
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-xs font-semibold text-[#d3ddd5]">
                  2
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#d3ddd5]">
                    Review and approve access
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-[#a6b5aa]">
                    Shopify will show the requested product, inventory, order,
                    and publishing permissions. Sign in to the correct store
                    and approve to continue.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-xs font-semibold text-[#d3ddd5]">
                  3
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#d3ddd5]">
                    Return to Helious AI
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-[#a6b5aa]">
                    We securely save the store authorization on our server. You
                    never need to paste an API key, password, or access token here.
                  </p>
                </div>
              </li>
            </ol>

            <button
              type="button"
              onClick={onSignOut}
              className="mt-6 flex w-full items-center justify-center gap-2 text-xs text-[#a6b5aa] transition hover:text-white"
            >
              <LogOut size={14} />
              Sign out
            </button>
          </>
        )}

        {error ? (
          <p role="alert" className="mt-5 flex items-start gap-2 text-xs leading-5 text-[#ffb2a7]">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            {error}
          </p>
        ) : null}
      </section>
    </main>
  );
}
