import { expect, spyOn, test } from "bun:test";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { ReactNode } from "react";
import * as Auth from "@/hooks/useAuth";
import * as Atmo from "@/lib/atmoRsvpEmbedClient";
import { useAtmoRsvpEmbed } from "@/hooks/useAtmoRsvpEmbed";

test("renders event details and enables RSVP while followed attendees are still loading", async () => {
  const did = "did:plc:viewer";
  const auth = spyOn(Auth, "useAuth").mockReturnValue({
    session: { did }, getOAuthSession: () => ({ did }) as unknown as OAuthSession, oauthSessionReloadSeq: 1,
  } as ReturnType<typeof Auth.useAuth>);
  const event = spyOn(Atmo, "fetchAtmoRsvpEmbed").mockResolvedValue({
    eventUri: "at://did:plc:host/community.lexicon.calendar.event/party", eventCid: "cid",
    name: "Launch Party", followedAttendees: [],
  });
  const viewer = Promise.withResolvers<Atmo.AtmoRsvpViewerResponse>();
  const follows = Promise.withResolvers<Set<string>>();
  const response = spyOn(Atmo, "fetchAtmoViewerResponse").mockReturnValue(viewer.promise);
  const graph = spyOn(Atmo, "fetchViewerFollowedDids").mockReturnValue(follows.promise);
  const attendees = spyOn(Atmo, "fetchAtmoAttendees").mockResolvedValue([{ did, status: "going" }]);
  const cache = new QueryClient();
  try {
    const { result } = renderHook(() => useAtmoRsvpEmbed("https://atmo.rsvp/p/host.test/e/party", true), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.data?.name).toBe("Launch Party"));
    expect(result.current.viewerReady).toBe(false);
    viewer.resolve({ status: "going", rkey: "mine" });
    await waitFor(() => expect(result.current.viewerReady).toBe(true));
    expect(result.current.data?.viewer?.rkey).toBe("mine");
    expect(result.current.data?.followedAttendees).toEqual([]);
    follows.resolve(new Set([did]));
    await waitFor(() => expect(result.current.data?.followedAttendees).toHaveLength(1));
  } finally {
    cleanup();
    cache.clear();
    for (const spy of [auth, event, response, graph, attendees]) spy.mockRestore();
  }
});
