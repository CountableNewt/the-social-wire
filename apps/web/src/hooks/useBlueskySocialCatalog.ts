"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { getBlueskySocialCatalog, type BlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

const safetyByClient = new WeakMap<QueryClient, Map<string, { oauth: object; ready?: BlueskySocialCatalog }>>();

export function useBlueskySocialCatalog({ enabled = true, actor }: { enabled?: boolean; actor?: SocialActorScope } = {}) {
  const { session, getOAuthSession } = useAuth();
  const client = useQueryClient();
  const delegated = !!actor?.isDelegated && !!actor.ownerDid && !!actor.actorDid;
  const targetDid = delegated ? actor.actorDid : (session?.did ?? "");
  const resolveOAuth = delegated ? actor.getOAuthSession : getOAuthSession;
  const hasSession = delegated ? !!session && !!actor.getOAuthSession() : !!session;
  const key = delegated
    ? ["brandAccounts", actor.ownerDid, actor.actorDid, actor.sessionGeneration, "homeCatalog"]
    : ["blueskySocial", targetDid, "catalog", "cache-v1"];
  const query = useQuery({
    queryKey: key,
    enabled: enabled && hasSession,
    queryFn: async ({ signal }) => {
      actor?.assertCurrentActor?.();
      const oauth = resolveOAuth();
      if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
      if (oauth.did !== targetDid) throw new Error("Your account changed. Please reload this feed.");
      let requests = safetyByClient.get(client);
      if (!requests) { requests = new Map(); safetyByClient.set(client, requests); }
      const request: { oauth: object; ready?: BlueskySocialCatalog } = { oauth };
      requests.set(JSON.stringify(key), request);
      try {
        const result = await getBlueskySocialCatalog(oauth, signal, { previousCatalog: client.getQueryData<BlueskySocialCatalog>(key), onReady: catalog => {
          if (!signal.aborted && resolveOAuth() === oauth) {
            request.ready = catalog;
            client.setQueryData(key, catalog);
          }
        } });
        actor?.assertCurrentActor?.();
        return result;
      } finally {
        if (requests.get(JSON.stringify(key)) === request) requests.delete(JSON.stringify(key));
      }
    },
    staleTime: 60_000,
    gcTime: delegated ? 5 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000,
    refetchOnMount: "always",
    retry: false,
  });
  // onReady may be published by another observer of this shared catalog query.
  // Wait for verified safety, not the optional saved-feed metadata tail.
  const refetchSafety = () => new Promise<BlueskySocialCatalog>((resolve, reject) => {
    const oauth = resolveOAuth();
    const pending = safetyByClient.get(client)?.get(JSON.stringify(key));
    const unsubscribe = client.getQueryCache().subscribe(event => {
      if (event.type !== "updated" || event.action.type !== "success" || !event.action.manual) return;
      if (JSON.stringify(event.query.queryKey) !== JSON.stringify(key) || resolveOAuth() !== oauth) return;
      const catalog = event.query.state.data as BlueskySocialCatalog;
      if (catalog?.moderation.userDid !== oauth?.did) return;
      unsubscribe();
      resolve(catalog);
    });
    // A completed safety phase belongs to the preceding gesture. Retire its
    // optional metadata tail so this gesture gets fresh preferences; only an
    // unfinished safety phase can be shared by concurrent refresh callers.
    void query.refetch({ cancelRefetch: !!pending && (pending.ready !== undefined || pending.oauth !== oauth) }).then(result => {
      unsubscribe();
      if (result.isError) reject(result.error);
      else if (result.data && resolveOAuth() === oauth) resolve(result.data);
      else reject(new Error("Your account changed. Please reload this feed."));
    }, error => { unsubscribe(); reject(error); });
  });
  return { ...query, refetchSafety };
}
