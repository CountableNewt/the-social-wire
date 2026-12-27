"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { composeBlueskyPostLink, resolveBlueskyPostLink } from "@/lib/blueskyPostLink";

export function useComposeQuotedPost(
  text: string,
  session: OAuthSession | null | undefined,
  enabled = true,
  options?: { moderation?: ModerationOpts; initialRemovedUrl?: string },
) {
  const link = enabled ? composeBlueskyPostLink(text) : undefined;
  const [removed, setRemoved] = useState<string | undefined>(options?.initialRemovedUrl);
  const [settledKey, setSettledKey] = useState<string>();
  const [latched, setLatched] = useState<{ did?: string; url: string; post: AppBskyFeedDefs.PostView }>();
  const linkKey = link ? `${link.actor}:${link.rkey}` : undefined;

  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(linkKey), 350);
    return () => clearTimeout(timer);
  }, [linkKey]);

  const dismissed = !!link && link.url === (removed ?? options?.initialRemovedUrl);
  const active = enabled && !!link && !dismissed;

  const query = useQuery({
    queryKey: ["blueskySocial", session?.did, "composeQuotedPost", link?.actor, link?.rkey],
    enabled: active && linkKey === settledKey && !!session,
    queryFn: async ({ signal }): Promise<AppBskyFeedDefs.PostView | null> => {
      return await resolveBlueskyPostLink(session!, link!, {
        moderation: options?.moderation,
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      }).catch(() => null);
    },
    retry: false,
    staleTime: 10 * 60_000,
  });

  // Latch a resolved pasted quote so deleting the raw URL from text keeps the quote attached
  // until the user explicitly clicks "Remove Quote" or switches accounts.
  const resolvedPost = active ? query.data ?? undefined : undefined;
  const latchedForSession = enabled && latched && latched.did === session?.did ? latched : undefined;
  if (
    resolvedPost &&
    link &&
    session?.did &&
    (latched?.did !== session.did || latched.url !== link.url || latched.post.uri !== resolvedPost.uri)
  ) {
    setLatched({ did: session.did, url: link.url, post: resolvedPost });
  }

  const quote = enabled
    ? (active ? resolvedPost ?? (latchedForSession?.url === link.url ? latchedForSession.post : undefined) : !link ? latchedForSession?.post : undefined)
    : undefined;

  // Suppress external link-card preview while checking a candidate post link, once resolved as a quote,
  // or after the user explicitly removed the quote for that URL.
  const excludeLinkPreviewUrl = enabled && link && (dismissed || query.isPending || !!query.data)
    ? link.url
    : undefined;

  return {
    link,
    quote,
    loading: active && !!session && query.isPending && !quote,
    needsResolution: active && !!session && query.isPending && !quote,
    excludeLinkPreviewUrl,
    remove: () => {
      const targetUrl = link?.url ?? latchedForSession?.url;
      if (targetUrl) setRemoved(targetUrl);
      setLatched(undefined);
    },
    reset: () => {
      setRemoved(undefined);
      setLatched(undefined);
    },
    resolve: async (): Promise<AppBskyFeedDefs.PostView | undefined> => {
      if (!enabled || !session) return undefined;
      if (active) {
        if (!query.isPending) return query.data ?? undefined;
        return (await query.refetch()).data ?? undefined;
      }
      return !link ? latchedForSession?.post : undefined;
    },
  };
}
