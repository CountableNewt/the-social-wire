"use client";

import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { ChevronDown, Layers } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import { getBrandAccountPublicProfile } from "@/lib/brandAccounts/brandAccountPublicProfile";
import { getSectionDefinition } from "@/lib/multiColumn/sections";
import type {
  MultiColumnSectionId,
  PaneAccountScope,
} from "@/lib/multiColumn/types";
import { cn } from "@/lib/utils";

interface ColumnAccountPickerProps {
  section: MultiColumnSectionId;
  accountScope: PaneAccountScope;
  onChange: (nextScope: PaneAccountScope) => void;
}

export function ColumnAccountPicker({
  section,
  accountScope,
  onChange,
}: ColumnAccountPickerProps) {
  const { session } = useAuth();
  const ownerDid = session?.did ?? "";
  const brandDids = useBrandAccounts(ownerDid, !!ownerDid);
  const appView = getAtprotoNetwork().publicAppView;
  const def = getSectionDefinition(section);

  const dids = useMemo(
    () => (ownerDid ? [ownerDid, ...brandDids.filter((did) => did !== ownerDid)] : []),
    [ownerDid, brandDids],
  );

  const profileQueries = useQueries({
    queries: dids.map((did) => ({
      queryKey: ["brandPublicProfile", did, appView],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getBrandAccountPublicProfile(did, appView, signal),
      staleTime: 300_000,
      retry: false,
      enabled: def.supportsAccountScope && dids.length > 0,
    })),
  });

  const identities = dids.map((did, index) => {
    const query = profileQueries[index];
    return !query?.isError && query?.data?.did === did ? query.data : undefined;
  });

  const personalIdentity = identities[0];
  const resolvedValue =
    accountScope === "all" && def.supportsAllAccounts
      ? "all"
      : accountScope === "personal" || accountScope === ownerDid
        ? "personal"
        : brandDids.includes(accountScope)
          ? accountScope
          : "personal";

  const selectedIndex =
    resolvedValue === "personal"
      ? 0
      : resolvedValue === "all"
        ? -1
        : dids.indexOf(resolvedValue);
  const selectedIdentity = selectedIndex >= 0 ? identities[selectedIndex] : undefined;

  const triggerLabel =
    resolvedValue === "all"
      ? "All Accounts"
      : selectedIdentity?.handle
        ? `@${selectedIdentity.handle}`
        : resolvedValue === "personal"
          ? personalIdentity?.handle
            ? `@${personalIdentity.handle}`
            : "Personal"
          : "Delegated Account";

  const canSwitch = def.supportsAccountScope && brandDids.length > 0;
  if (!canSwitch) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <Avatar src={personalIdentity?.avatar} alt="" size={16} className="shrink-0" />
        <span className="truncate">{triggerLabel}</span>
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Choose Column Account"
        className={cn(
          "relative inline-flex h-6 min-w-0 max-w-[13rem] items-center gap-1.5 rounded-full border pl-1.5 pr-7 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
          resolvedValue !== "personal"
            ? "border-primary/45 bg-primary/10 text-foreground hover:border-primary/65"
            : "border-border/80 bg-card text-foreground hover:border-primary/35 hover:bg-muted/50",
        )}
      >
        {resolvedValue === "all" ? (
          <Layers className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        ) : (
          <Avatar
            src={selectedIdentity?.avatar}
            alt=""
            size={16}
            className="shrink-0"
          />
        )}
        <span className="min-w-0 truncate leading-none">{triggerLabel}</span>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-60 p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Column Account
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={resolvedValue}
            onValueChange={(value) => {
              if (typeof value === "string" && value) onChange(value);
            }}
          >
            {def.supportsAllAccounts ? (
              <DropdownMenuRadioItem
                value="all"
                closeOnClick
                className="flex items-center gap-2 rounded-lg py-1.5 pl-2 pr-8 text-xs"
              >
                <Layers className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">All Accounts</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    Merged Personal + Delegated
                  </span>
                </div>
              </DropdownMenuRadioItem>
            ) : null}
            {dids.map((did, index) => {
              const identity = identities[index];
              const isPersonal = index === 0;
              const value = isPersonal ? "personal" : did;
              const title =
                identity?.displayName ||
                (identity?.handle ? `@${identity.handle}` : undefined) ||
                (isPersonal ? "Personal Account" : `Delegated Account ${index}`);
              const subtitle = identity?.handle ? `@${identity.handle}` : did;
              return (
                <DropdownMenuRadioItem
                  key={did}
                  value={value}
                  closeOnClick
                  className="flex items-center gap-2 rounded-lg py-1.5 pl-2 pr-8 text-xs"
                >
                  <Avatar
                    src={identity?.avatar}
                    alt=""
                    size={22}
                    className="shrink-0"
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">{title}</span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {subtitle}
                    </span>
                  </div>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
