"use client";

import { useState, type FormEvent } from "react";
import { BadgeCheck, CircleUserRound, LogOut, Save, Store } from "lucide-react";
import type { AppUser, ConnectedShop } from "@/components/AccessScreen";

type ProfileViewProps = {
  user: AppUser;
  shops: ConnectedShop[];
  onSave: (displayName: string) => Promise<AppUser>;
  onSignOut: () => void;
};

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Could not save your profile. Please try again.";
}

export default function ProfileView({
  user,
  shops,
  onSave,
  onSignOut,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedName = displayName.trim();
    if (!normalizedName || normalizedName.length > 80) {
      setError("Enter a display name between 1 and 80 characters.");
      return;
    }

    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const updatedUser = await onSave(normalizedName);
      setDisplayName(updatedUser.displayName ?? normalizedName);
      setSaved(true);
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  const initials = (displayName || user.email || "H")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="mx-auto w-full max-w-3xl">
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-gradient-to-r from-emerald-50 to-white px-6 py-7 sm:px-8">
          <div className="flex items-center gap-4">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-lg font-semibold text-white">
              {initials || <CircleUserRound size={26} aria-hidden="true" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                Your profile
              </h2>
              <p className="mt-1 truncate text-sm text-slate-500">
                Manage your Helious AI account.
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-6 p-6 sm:p-8">
          <div>
            <label
              htmlFor="profile-display-name"
              className="mb-2 block text-sm font-medium text-slate-700"
            >
              Display name
            </label>
            <input
              id="profile-display-name"
              name="displayName"
              type="text"
              autoComplete="name"
              maxLength={80}
              required
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setSaved(false);
              }}
              className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              This name appears in Helious AI and doesn’t change your Google account.
            </p>
          </div>

          <div>
            <label
              htmlFor="profile-email"
              className="mb-2 block text-sm font-medium text-slate-700"
            >
              Sign-in email
            </label>
            <input
              id="profile-email"
              type="email"
              value={user.email ?? ""}
              readOnly
              className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-600"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Your email is managed by Google sign-in.
            </p>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <div className="mb-3 flex items-center gap-2">
              <Store size={16} className="text-slate-500" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-800">
                Connected Shopify stores
              </h3>
            </div>
            {shops.length ? (
              <ul className="space-y-2">
                {shops.map((shop) => (
                  <li
                    key={shop.id}
                    className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700"
                  >
                    <BadgeCheck
                      size={16}
                      className="shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <span className="truncate">{shop.domain}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">
                No Shopify stores are connected to your account.
              </p>
            )}
          </div>

          {error ? (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          ) : saved ? (
            <p role="status" className="text-sm text-emerald-700">
              Profile saved.
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 transition hover:bg-rose-50 hover:text-rose-700"
            >
              <LogOut size={15} aria-hidden="true" />
              Sign out
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                !displayName.trim() ||
                displayName.trim() === (user.displayName ?? "")
              }
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save size={15} aria-hidden="true" />
              {saving ? "Saving..." : "Save profile"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
