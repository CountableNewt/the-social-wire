"use client";

import type { ModerationOpts } from "@atproto/api";
import type { BlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { useMutation, useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { changeSocialLabeler, getSocialLabeler, getSocialModerationSettings, type SocialLabelerChange } from "@/lib/socialModerationClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

type VisibilityChange = Extract<SocialLabelerChange, { type: "label" | "builtin" }>;
type Settings = Awaited<ReturnType<typeof getSocialModerationSettings>>;

function applyVisibility(moderation: ModerationOpts, change: VisibilityChange) {
  const { prefs } = moderation;
  if (change.type === "builtin") {
    return { ...moderation, prefs: { ...prefs, labels: { ...prefs.labels, [change.label]: change.visibility } } };
  }
  const labelers = prefs.labelers.map(service => service.did === change.did
    ? { ...service, labels: { ...service.labels, [change.label]: change.visibility } }
    : service);
  return { ...moderation, prefs: { ...prefs, labelers } };
}

function updatedCatalog(catalog: BlueskySocialCatalog, change: VisibilityChange): BlueskySocialCatalog {
  // Names and avatars were approved under the old rules. Rehydrate them only
  // after the strict catalog has checked the new preferences.
  const { userDid, prefs, labelDefs } = applyVisibility(catalog.moderation, change);
  return {
    ...catalog,
    moderation: { userDid, prefs, labelDefs },
    feeds: catalog.feeds.map(feed => feed.kind === "following" ? feed : {
      ...feed, avatar: undefined, name: feed.kind === "feed" ? "Saved Feed" : "Saved List",
    }),
  };
}

export function useSocialModerationSettings() {
  const auth = useAuth();
  const client = useQueryClient();
  const did = auth.session?.did;
  const session = () => {
    const value = auth.getOAuthSession();
    if (!value) throw new Error(SCOPE_RECOVERY_MESSAGE);
    if (value.did !== did) throw new Error("Your account changed. Reload Settings.");
    return value;
  };
  const queryKey = ["blueskySocial", did ?? ""];
  const settingsKey = [...queryKey, "moderationSettings", auth.oauthSessionReloadSeq];
  const settings = useQuery({
    queryKey: settingsKey,
    enabled: !!did,
    queryFn: ({ signal }) => getSocialModerationSettings(session(), signal),
    retry: false,
  });
  const lookup = useMutation({ mutationFn: (actor: string) => getSocialLabeler(session(), actor) });
  const change = useMutation({
    mutationFn: (value: SocialLabelerChange) => changeSocialLabeler(session(), value),
    onSuccess: async (_, value) => {
      if (auth.getOAuthSession()?.did !== did) return;
      if (value.type === "label" || value.type === "builtin") {
        const catalogKey = [...queryKey, "catalog", "cache-v1"];
        // Raw profiles are keyed by labeler membership and moderated on render.
        // A visibility change leaves that membership intact.
        await client.cancelQueries({ queryKey, predicate: q => q.queryKey[2] !== "profile" });
        if (auth.getOAuthSession()?.did !== did) return;
        const cache = client.getQueryCache();
        const active = (q: Query) => q.isActive() && q.state.status === "success";
        const editor = cache.find({ queryKey: settingsKey, predicate: active });
        const catalog = cache.find({ queryKey: catalogKey, predicate: active });
        if (editor) {
          client.setQueryData<Settings>(settingsKey, old => old && {
            ...old, moderation: applyVisibility(old.moderation, value),
          });
        }
        if (catalog) {
          client.setQueryData<BlueskySocialCatalog>(catalogKey, old => old && updatedCatalog(old, value));
          void client.invalidateQueries({ queryKey: catalogKey, exact: true });
        }
        // Timelines and other projections can contain pre-filtered content.
        void client.resetQueries({
          queryKey,
          predicate: q => q !== editor && q !== catalog && q.queryKey[2] !== "profile",
        });
        return;
      }
      await client.cancelQueries({ queryKey });
      // Reset removes previous safety definitions before active queries reload.
      await client.resetQueries({ queryKey });
    },
  });
  return { settings, lookup, change };
}
