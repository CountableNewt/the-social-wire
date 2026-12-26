"use client";

import { AppBskyGraphDefs } from "@atproto/api";
import { useQuery } from "@tanstack/react-query";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useSelectedAppView } from "@/hooks/useSelectedAppView";
import { createPublicAppViewAgent } from "@/lib/atprotoClient";
import type { LiveStreamChannel } from "@/lib/livestream/streamplaceDirectory";

export async function followedStreamers(actor: string, ids: string[], signal: AbortSignal) {
  const graph = createPublicAppViewAgent().app.bsky.graph;
  // getRelationships accepts 30 other actors. The live directory has at most 100.
  const requests = [];
  for (let i = 0; i < ids.length; i += 30) {
    requests.push(graph.getRelationships({ actor, others: ids.slice(i, i + 30) }, { signal }));
  }
  const followed = new Set<string>();
  for (const { data } of await Promise.all(requests)) {
    if (data.actor && data.actor !== actor) throw new Error("Unexpected viewer for stream follows.");
    for (const row of data.relationships) {
      if (AppBskyGraphDefs.isRelationship(row) && row.following) followed.add(row.did);
    }
  }
  return followed;
}

export function useStreamFollows(channels: LiveStreamChannel[]) {
  const auth = useOptionalAuth();
  const did = auth?.session?.did;
  const appView = useSelectedAppView();
  const ids = channels.map(channel => channel.did).filter(id => id !== did).sort();
  const relationships = useQuery({
    queryKey: ["blueskySocial", did, "streamFollows", appView.publicAppView, ids],
    enabled: !!did && ids.length > 0,
    queryFn: ({ signal }) => followedStreamers(did!, ids, signal),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const checking = !!did && ids.length > 0 && relationships.isPending;
  return { did, checking, relationships };
}
