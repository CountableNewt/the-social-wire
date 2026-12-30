"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchWebTile, fetchWebTileResource, type WebTileMedia } from "@/lib/webTileClient";
import type { WebTileReference } from "@/lib/webTileReference";

/** Resolves validated DASL Web Tile manifest metadata through AppView XRPC. */
export function useWebTile(ref: WebTileReference | null | undefined) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  return useQuery({
    queryKey: ["socialWebTile", session?.did, oauthSessionReloadSeq, ref?.uri, ref?.cid ?? ""],
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to load Web Tile details.");
      return fetchWebTile(oauth, ref!, signal);
    },
    enabled: !!session && !!ref,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/** Loads a CID-verified static preview image (icon or screenshot) as a temporary object URL. */
export function useWebTilePreviewUrl(did: string | undefined, media: WebTileMedia | undefined): string | undefined {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const [resolved, setResolved] = useState<{ key: string; url: string } | null>(null);
  const requestKey = session && did && media
    ? `${session.did}|${oauthSessionReloadSeq}|${did}|${media.cid}`
    : null;

  useEffect(() => {
    if (!requestKey || !did || !media) return;
    const oauth = getOAuthSession();
    if (!oauth) return;

    const controller = new AbortController();
    let createdUrl: string | undefined;

    void fetchWebTileResource(oauth, did, media.cid, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy], { type: media.contentType });
        createdUrl = URL.createObjectURL(blob);
        setResolved({ key: requestKey, url: createdUrl });
      })
      .catch(() => {
        // Preview image is optional; keep card usable without it.
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [requestKey, getOAuthSession, did, media]);

  return requestKey && resolved?.key === requestKey ? resolved.url : undefined;
}
