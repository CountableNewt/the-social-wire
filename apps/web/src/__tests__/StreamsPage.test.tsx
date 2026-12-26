import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as auth from "@/hooks/useAuth";
import * as agent from "@/lib/atprotoClient";
import * as cards from "@/components/media/StreamPreviewCard";
import { followedStreamers } from "@/hooks/useStreamFollows";
import { SidebarProvider } from "@/components/ui/sidebar";
import StreamsPage from "@/app/media/streams/page";
import * as viewport from "@/hooks/use-mobile";
import * as directory from "@/hooks/useLiveStreams";

afterEach(cleanup);

it("distinguishes loading, an empty directory, and a failed refresh", () => {
  const refetch = mock(() => Promise.resolve());
  const state = { isPending: true, isSuccess: false, isFetching: true, isError: false, data: [], refetch };
  const mobile = spyOn(viewport, "useIsMobile").mockReturnValue(false);
  const hook = spyOn(directory, "useLiveStreams").mockImplementation(() => state as unknown as ReturnType<typeof directory.useLiveStreams>);
  try {
    const client = new QueryClient();
    const page = () => <QueryClientProvider client={client}><SidebarProvider><StreamsPage /></SidebarProvider></QueryClientProvider>;
    const view = render(page());
    expect(screen.getByRole("status").textContent).toContain("Loading");
    Object.assign(state, { isPending: false, isSuccess: true, isFetching: false });
    view.rerender(page());
    expect(screen.getByText("No streams are live right now.")).toBeTruthy();
    Object.assign(state, { isSuccess: false, isError: true });
    view.rerender(page());
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Streams" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  } finally {
    hook.mockRestore();
    mobile.mockRestore();
  }
});

it("groups streams by outgoing follows, preserves directory order and isolates viewers", async () => {
  const channels = ["one", "two", "three"].map(name => ({ did: "did:plc:" + name, handle: name, title: name }));
  let did = "did:plc:viewer";
  const viewer = spyOn(auth, "useOptionalAuth").mockImplementation(() => ({ session: { did } }) as ReturnType<typeof auth.useOptionalAuth>);
  const hook = spyOn(directory, "useLiveStreams").mockReturnValue({ data: channels, isSuccess: true } as unknown as ReturnType<typeof directory.useLiveStreams>);
  const card = spyOn(cards, "StreamPreviewCard").mockImplementation(({ channel }) => <p>{channel.title}</p>);
  const getRelationships = mock(async ({actor, others}: {actor: string; others: string[]}) => ({ data: { actor, relationships: others.map((id, index) => ({
    $type: "app.bsky.graph.defs#relationship", did: id, followedBy: "incoming", following: actor === "did:plc:viewer" && index !== 1 ? "outgoing" : undefined,
  })) } }));
  const api = spyOn(agent, "createPublicAppViewAgent").mockReturnValue({ app: { bsky: { graph: { getRelationships } } } } as unknown as ReturnType<typeof agent.createPublicAppViewAgent>);
  const mobile = spyOn(viewport, "useIsMobile").mockReturnValue(false);
  try {
    const client = new QueryClient();
    const page = () => <QueryClientProvider client={client}><SidebarProvider><StreamsPage /></SidebarProvider></QueryClientProvider>;
    const view = render(page());
    const section = await screen.findByRole("region", { name: "Subscribed" });
    expect(section.textContent).toBe("Subscribedonetwo");
    expect(screen.getByRole("region", { name: "Discover" }).textContent).toBe("Discoverthree");
    did = "did:plc:other";
    view.rerender(page());
    await screen.findByText("Nobody you follow is live right now.");
    expect(screen.getByRole("region", { name: "Discover" }).textContent).toBe("Discoveronetwothree");
    getRelationships.mockClear();
    await followedStreamers(did, Array.from({length: 100}, (_, i) => "did:plc:" + i), new AbortController().signal);
    expect(getRelationships.mock.calls.map(([input]) => input.others.length)).toEqual([30, 30, 30, 10]);
  } finally {
    for (const spy of [api, hook, card, viewer, mobile]) spy.mockRestore();
  }
});
