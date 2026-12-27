"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts, useBrandAccountSession } from "@/hooks/useBrandAccounts";
import { useSocialHomeAccountSwitcherPreference } from "@/hooks/useSocialHomeAccountSwitcherPreference";

export type SocialActorScope = {
  ownerDid: string;
  actorDid: string;
  isDelegated: boolean;
  getOAuthSession: () => OAuthSession | undefined;
  sessionGeneration: number;
  assertCurrentActor?: () => void;
};

export type SocialHomeAccountContextValue = {
  ownerDid: string;
  actorDid: string;
  isDelegated: boolean;
  accounts: string[];
  showSwitcher: boolean;
  canShowSwitcher: boolean;
  actorScope: SocialActorScope;
  sessionError?: string;
  sessionLoading: boolean;
  retrySession: () => void;
  selectAccount: (did: string) => void;
};

const SocialHomeAccountContext =
  createContext<SocialHomeAccountContextValue | null>(null);

export function SocialHomeAccountProvider({
  children,
  controlledActorDid,
  onSelectActor,
}: {
  children: ReactNode;
  controlledActorDid?: string;
  onSelectActor?: (did: string) => void;
}) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ownerDid = session?.did ?? "";
  const accounts = useBrandAccounts(ownerDid, !!ownerDid);
  const { showHomeAccountSwitcher } =
    useSocialHomeAccountSwitcherPreference(ownerDid);
  const [selection, setSelection] = useState<{
    ownerDid: string;
    actorDid?: string;
  }>({ ownerDid });

  const canShowSwitcher =
    controlledActorDid === undefined &&
    !!ownerDid &&
    showHomeAccountSwitcher &&
    accounts.length > 0;

  const selectedDid =
    controlledActorDid !== undefined
      ? controlledActorDid === ownerDid
        ? undefined
        : controlledActorDid
      : selection.ownerDid === ownerDid
        ? selection.actorDid
        : undefined;
  const allowDelegatedSelection =
    !!ownerDid && accounts.length > 0 &&
    (controlledActorDid !== undefined || showHomeAccountSwitcher);
  const actorDid =
    allowDelegatedSelection && selectedDid && accounts.includes(selectedDid)
      ? selectedDid
      : ownerDid;
  const isDelegated = !!ownerDid && actorDid !== ownerDid;

  const brandConnection = useBrandAccountSession(ownerDid, actorDid, isDelegated);
  const brandSession = brandConnection.session;
  const brandAssertRef = useRef(brandConnection.assertCurrentActor);
  useLayoutEffect(() => {
    brandAssertRef.current = brandConnection.assertCurrentActor;
  }, [brandConnection.assertCurrentActor]);

  const getActiveOAuthSession = useCallback((): OAuthSession | undefined => {
    if (isDelegated) return brandSession;
    return getOAuthSession() ?? undefined;
  }, [isDelegated, brandSession, getOAuthSession]);

  const assertActiveActor = useCallback(() => {
    if (isDelegated) brandAssertRef.current();
  }, [isDelegated]);

  const selectAccount = useCallback(
    (nextDid: string) => {
      if (!ownerDid) return;
      const resolved =
        nextDid === ownerDid || (allowDelegatedSelection && accounts.includes(nextDid))
          ? nextDid
          : ownerDid;
      if (onSelectActor) {
        onSelectActor(resolved);
        return;
      }
      setSelection({
        ownerDid,
        actorDid: resolved === ownerDid ? undefined : resolved,
      });
      if (
        pathname === "/social" &&
        (searchParams.get("feed") || searchParams.get("list"))
      ) {
        router.push("/social");
      }
    },
    [ownerDid, allowDelegatedSelection, accounts, onSelectActor, pathname, searchParams, router],
  );

  const actorScope = useMemo<SocialActorScope>(
    () => ({
      ownerDid,
      actorDid,
      isDelegated,
      getOAuthSession: getActiveOAuthSession,
      sessionGeneration: isDelegated
        ? brandConnection.generation
        : oauthSessionReloadSeq,
      assertCurrentActor: isDelegated ? assertActiveActor : undefined,
    }),
    [
      ownerDid,
      actorDid,
      isDelegated,
      getActiveOAuthSession,
      brandConnection.generation,
      oauthSessionReloadSeq,
      assertActiveActor,
    ],
  );

  const value = useMemo<SocialHomeAccountContextValue>(
    () => ({
      ownerDid,
      actorDid,
      isDelegated,
      accounts,
      showSwitcher: showHomeAccountSwitcher,
      canShowSwitcher,
      actorScope,
      sessionError: isDelegated ? brandConnection.error : undefined,
      sessionLoading:
        isDelegated && !brandConnection.session && !brandConnection.error,
      retrySession: brandConnection.retry,
      selectAccount,
    }),
    [
      ownerDid,
      actorDid,
      isDelegated,
      accounts,
      showHomeAccountSwitcher,
      canShowSwitcher,
      actorScope,
      brandConnection.error,
      brandConnection.session,
      brandConnection.retry,
      selectAccount,
    ],
  );

  return (
    <SocialHomeAccountContext.Provider value={value}>
      {children}
    </SocialHomeAccountContext.Provider>
  );
}

/** Ensures a SocialHomeAccountProvider exists even when SocialTimeline renders standalone. */
export function EnsureSocialHomeAccountProvider({
  children,
}: {
  children: ReactNode;
}) {
  const existing = useContext(SocialHomeAccountContext);
  if (existing) return <>{children}</>;
  return <SocialHomeAccountProvider>{children}</SocialHomeAccountProvider>;
}

export function useSocialHomeAccount(): SocialHomeAccountContextValue | null {
  return useContext(SocialHomeAccountContext);
}
