"use client";

import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  atmoRsvpEventReference,
  fetchAtmoRsvpEmbed,
  fetchAtmoAttendees,
  fetchAtmoViewerResponse,
  fetchViewerFollowedDids,
  writeAtmoRsvp,
  type AtmoRsvpViewerResponse,
  type AtmoRsvpStatus,
} from "@/lib/atmoRsvpEmbedClient";

const FOLLOWED_STALE_MS = 10 * 60_000;

/** atmo.rsvp event card data plus the viewer's Going/Interested toggle. */
export function useAtmoRsvpEmbed(href: string, enabled: boolean) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const queryClient = useQueryClient();
  const locked = useRef(false);
  const isEvent = !!atmoRsvpEventReference(href);
  const queryOptions = {
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  };
  const event = useQuery({
    ...queryOptions,
    queryKey: ["socialAtmoRsvpEvent", href],
    queryFn: async ({ signal }) => await fetchAtmoRsvpEmbed({ href, signal }) ?? null,
    enabled: enabled && isEvent,
  });
  const eventUri = event.data?.eventUri;
  const viewerDid = session?.did;
  const viewerKey = ["socialAtmoRsvpViewer", viewerDid, oauthSessionReloadSeq, eventUri];
  const viewer = useQuery({
    ...queryOptions,
    queryKey: viewerKey,
    queryFn: async ({ signal }) => await fetchAtmoViewerResponse(viewerDid!, eventUri!, signal) ?? null,
    enabled: enabled && !!eventUri && !!viewerDid,
  });
  const audience = useQuery({
    ...queryOptions,
    queryKey: ["socialAtmoRsvpAudience", viewerDid, oauthSessionReloadSeq, eventUri],
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== viewerDid) throw new Error("Account changed. Retry from the current account.");
      const [responses, followed] = await Promise.all([
        fetchAtmoAttendees(eventUri!, signal),
        queryClient.fetchQuery({
          queryKey: ["socialViewerFollowedDids", viewerDid, oauthSessionReloadSeq],
          queryFn: ({ signal: followSignal }) => fetchViewerFollowedDids(oauth, followSignal),
          staleTime: FOLLOWED_STALE_MS,
        }),
      ]);
      return { followed: responses.filter(row => followed.has(row.did)), count: responses.length };
    },
    enabled: enabled && !!eventUri && !!viewerDid,
  });
  const rsvp = useMutation({
    mutationKey: ["socialAtmoRsvp", session?.did, oauthSessionReloadSeq, href],
    mutationFn: async (target: AtmoRsvpStatus) => {
      const current = event.data;
      const oauth = getOAuthSession();
      if (!current || !oauth || !viewer.isSuccess || locked.current) return;
      if (oauth.did !== session?.did) throw new Error("Account changed. Retry from the current account.");
      locked.current = true;
      await queryClient.cancelQueries({ queryKey: viewerKey, exact: true });
      const previous = queryClient.getQueryData<AtmoRsvpViewerResponse | null>(viewerKey);
      const next = previous?.status === target ? undefined : target;
      // atmo.rsvp indexes asynchronously, so the local answer stays authoritative until the next refetch.
      queryClient.setQueryData(viewerKey, next ? { status: next, rkey: previous?.rkey ?? "" } : null);
      try {
        const rkey = await writeAtmoRsvp(oauth, { eventUri: current.eventUri, eventCid: current.eventCid, status: next, existingRkey: previous?.rkey || undefined });
        queryClient.setQueryData(viewerKey, next && rkey ? { status: next, rkey } : null);
      } catch (error) {
        queryClient.setQueryData(viewerKey, previous ?? null);
        throw error;
      } finally {
        locked.current = false;
      }
    },
  });
  const data = event.data && {
    ...event.data,
    responseCount: event.data.responseCount ?? audience.data?.count,
    followedAttendees: audience.data?.followed ?? [],
    viewer: viewer.data ?? undefined,
  };
  return { data, viewerReady: viewer.isSuccess, rsvp };
}
