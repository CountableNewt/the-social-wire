"use client";

import { useRef } from "react";
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  atmoRsvpEventReference,
  fetchAtmoRsvpEmbed,
  fetchViewerFollowedDids,
  writeAtmoRsvp,
  type AtmoRsvpEmbedMetadata,
  type AtmoRsvpStatus,
} from "@/lib/atmoRsvpEmbedClient";

const FOLLOWED_STALE_MS = 10 * 60_000;

/** atmo.rsvp event card data plus the viewer's Going/Interested toggle. */
export function useAtmoRsvpEmbed(href: string, enabled: boolean) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const queryClient = useQueryClient();
  const locked = useRef(false);
  const isEvent = !!atmoRsvpEventReference(href);
  // Viewer state must never be shared across account or OAuth-session changes.
  const queryKey: QueryKey = ["socialAtmoRsvpEmbed", session?.did, oauthSessionReloadSeq, href];
  const event = useQuery({
    queryKey,
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      return fetchAtmoRsvpEmbed({
        href, signal, viewerDid: oauth?.did,
        followedDids: () => queryClient.fetchQuery({
          queryKey: ["socialViewerFollowedDids", oauth?.did, oauthSessionReloadSeq],
          queryFn: ({ signal: followSignal }) => fetchViewerFollowedDids(oauth!, followSignal),
          staleTime: FOLLOWED_STALE_MS,
        }),
      });
    },
    enabled: enabled && isEvent,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const rsvp = useMutation({
    mutationKey: ["socialAtmoRsvp", session?.did, oauthSessionReloadSeq, href],
    mutationFn: async (target: AtmoRsvpStatus) => {
      const current = queryClient.getQueryData<AtmoRsvpEmbedMetadata>(queryKey);
      const oauth = getOAuthSession();
      if (!current || !oauth || locked.current) return;
      if (oauth.did !== session?.did) throw new Error("Account changed. Retry from the current account.");
      locked.current = true;
      const previous = current.viewer;
      const next = previous?.status === target ? undefined : target;
      // atmo.rsvp indexes asynchronously, so the local answer stays authoritative until the next refetch.
      queryClient.setQueryData<AtmoRsvpEmbedMetadata>(queryKey, data => data && withViewer(data, next && { status: next, rkey: previous?.rkey ?? "" }));
      try {
        const rkey = await writeAtmoRsvp(oauth, { eventUri: current.eventUri, eventCid: current.eventCid, status: next, existingRkey: previous?.rkey || undefined });
        queryClient.setQueryData<AtmoRsvpEmbedMetadata>(queryKey, data => data && withViewer(data, next && rkey ? { status: next, rkey } : undefined));
      } catch (error) {
        queryClient.setQueryData<AtmoRsvpEmbedMetadata>(queryKey, data => data && withViewer(data, previous));
        throw error;
      } finally {
        locked.current = false;
      }
    },
  });
  return { event, rsvp, isEvent };
}

function withViewer(data: AtmoRsvpEmbedMetadata, viewer: AtmoRsvpEmbedMetadata["viewer"]): AtmoRsvpEmbedMetadata {
  const next = { ...data };
  delete next.viewer;
  return viewer ? { ...next, viewer } : next;
}
