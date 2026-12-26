"use client";

import Link from "next/link";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { useSocialHomeAccountSwitcherPreference } from "@/hooks/useSocialHomeAccountSwitcherPreference";

export function SocialHomeAccountSwitcherSettings() {
  const { session } = useAuth();
  const ownerDid = session?.did ?? "";
  const accounts = useBrandAccounts(ownerDid, !!ownerDid);
  const { showHomeAccountSwitcher, setShowHomeAccountSwitcher } =
    useSocialHomeAccountSwitcherPreference(ownerDid);

  if (!ownerDid) return null;

  return (
    <section
      id="home-account-switcher"
      aria-label="Home Account Switcher"
      className="rounded-xl border p-4"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-2">
        <div className="flex min-h-10 items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-foreground">
              Show Account Switcher on Home
            </h3>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              Quickly switch between your personal and linked delegated
              accounts&apos; feeds from Social Home.
            </p>
          </div>
          <Switch
            className="shrink-0"
            checked={showHomeAccountSwitcher}
            onCheckedChange={setShowHomeAccountSwitcher}
            aria-label="Show Account Switcher on Home"
          />
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          {accounts.length > 0
            ? `${accounts.length} delegated ${accounts.length === 1 ? "account" : "accounts"} linked. `
            : "Automatically hidden until you link a delegated account. "}
          Manage linked accounts in{" "}
          <Link href="/brand-accounts" className="underline hover:text-foreground">
            Delegated Accounts
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
