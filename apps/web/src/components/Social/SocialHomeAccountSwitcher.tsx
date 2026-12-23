"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";
import { ChevronDown, EyeOff, Users } from "lucide-react";
import { useSocialHomeAccount } from "@/contexts/SocialHomeAccountContext";
import { Avatar } from "@/components/shared/Avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import { getBrandAccountPublicProfile } from "@/lib/brandAccounts/brandAccountPublicProfile";
import { cn } from "@/lib/utils";

export function SocialHomeAccountSwitcher() {
  const router = useRouter();
  const homeAccount = useSocialHomeAccount();
  const appView = getAtprotoNetwork().publicAppView;

  const ownerDid = homeAccount?.ownerDid ?? "";
  const accounts = homeAccount?.accounts;
  const canShowSwitcher = homeAccount?.canShowSwitcher ?? false;
  const actorDid = homeAccount?.actorDid ?? ownerDid;
  const isDelegated = homeAccount?.isDelegated ?? false;

  const dids = useMemo(
    () =>
      canShowSwitcher && ownerDid && accounts?.length
        ? [ownerDid, ...accounts.filter((did) => did !== ownerDid)]
        : [],
    [canShowSwitcher, ownerDid, accounts],
  );

  const queries = useQueries({
    queries: dids.map((did) => ({
      queryKey: ["brandPublicProfile", did, appView],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getBrandAccountPublicProfile(did, appView, signal),
      staleTime: 300_000,
      retry: false,
    })),
  });

  if (!canShowSwitcher || !homeAccount || dids.length < 2) return null;

  const identities = dids.map((did, index) => {
    const query = queries[index];
    return !query?.isError && query?.data?.did === did ? query.data : undefined;
  });

  const activeIndex = Math.max(0, dids.indexOf(actorDid));
  const activeIdentity = identities[activeIndex];
  const triggerLabel = isDelegated
    ? activeIdentity?.handle
      ? `@${activeIdentity.handle}`
      : activeIdentity?.displayName || "Delegated Account"
    : "Personal";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Switch Social Home Account"
        data-social-home-account-switcher=""
        className={cn(
          "relative inline-flex h-9 min-w-0 max-w-full flex-1 items-center gap-2 rounded-full border pl-1.5 pr-9 text-xs font-medium shadow-2xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:flex-initial sm:max-w-[10.5rem] md:max-w-[11.5rem] xl:max-w-[14rem]",
          isDelegated
            ? "border-primary/45 bg-primary/10 text-foreground hover:border-primary/65"
            : "border-border/80 bg-card/80 text-foreground hover:border-primary/35 hover:bg-muted/50",
        )}
      >
        <Avatar
          src={activeIdentity?.avatar}
          alt=""
          size={24}
          className="shrink-0"
        />
        <span className="min-w-0 truncate text-left leading-none">
          {triggerLabel}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-64 p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Switch Account
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={actorDid}
            onValueChange={(value) => {
              if (typeof value === "string" && value) {
                homeAccount.selectAccount(value);
              }
            }}
          >
            {dids.map((did, index) => {
              const identity = identities[index];
              const personal = did === ownerDid;
              const title =
                identity?.displayName ||
                (identity?.handle ? `@${identity.handle}` : undefined) ||
                (personal ? "Personal Account" : `Delegated Account ${index}`);
              const subtitle = identity?.handle
                ? `@${identity.handle}`
                : did;
              return (
                <DropdownMenuRadioItem
                  key={did}
                  value={did}
                  closeOnClick
                  className="flex items-center gap-2.5 rounded-lg py-2 pl-2 pr-8"
                >
                  <Avatar
                    src={identity?.avatar}
                    alt=""
                    size={28}
                    className="shrink-0"
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {title}
                      </span>
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {personal ? "Personal" : "Delegated"}
                      </span>
                    </div>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {subtitle}
                    </span>
                  </div>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="gap-2 rounded-lg px-2 py-1.5 text-xs"
          onClick={() => router.push("/brand-accounts")}
        >
          <Users aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>Manage Delegated Accounts</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="gap-2 rounded-lg px-2 py-1.5 text-xs"
          onClick={() => router.push("/me/settings#home-account-switcher")}
        >
          <EyeOff aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>Hide Switcher in Settings</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
