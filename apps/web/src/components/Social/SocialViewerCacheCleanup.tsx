"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useSelectedAppView } from "@/hooks/useSelectedAppView";

export function SocialViewerCacheCleanup() {
  const { session, oauthSessionReloadSeq } = useAuth();
  const appView = useSelectedAppView();
  const queryClient = useQueryClient();
  const previousViewerDid = useRef(session?.did);
  const previousSequence = useRef(oauthSessionReloadSeq);
  const previousAppViewKey = useRef(`${appView.appViewDid}|${appView.publicAppView}`);
  useEffect(() => {
    const previous = previousViewerDid.current;
    if (previous && previous !== session?.did) {
      void queryClient.cancelQueries({ queryKey: ["blueskySocial", previous] });
      queryClient.removeQueries({ queryKey: ["blueskySocial", previous] });
    }
    if (previous === session?.did && session?.did && previousSequence.current !== oauthSessionReloadSeq) {
      const queryKey = ["blueskySocial", session.did];
      // A new OAuth handle refreshes the stable cache without discarding its rows.
      void queryClient.cancelQueries({ queryKey }).then(() => queryClient.invalidateQueries({ queryKey }));
    }
    previousSequence.current = oauthSessionReloadSeq;
    previousViewerDid.current = session?.did;
  }, [queryClient, session?.did, oauthSessionReloadSeq]);
  useEffect(() => {
    const nextKey = `${appView.appViewDid}|${appView.publicAppView}`;
    if (previousAppViewKey.current === nextKey) return;
    previousAppViewKey.current = nextKey;
    void Promise.all([
      queryClient.cancelQueries({ queryKey: ["blueskySocial"] }).then(() => queryClient.resetQueries({ queryKey: ["blueskySocial"] })),
      queryClient.invalidateQueries({ queryKey: ["viewerProfile"] }),
      queryClient.invalidateQueries({ queryKey: ["profileBioFacets"] }),
    ]);
  }, [queryClient, appView.appViewDid, appView.publicAppView]);
  return null;
}
