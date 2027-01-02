import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { useState, type KeyboardEvent } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SocialPeopleTextField } from "@/components/Social/SocialPeopleTextField";
import * as auth from "@/hooks/useAuth";
import * as catalog from "@/hooks/useBlueskySocialCatalog";
import * as discovery from "@/hooks/useSocialDiscovery";
import * as marketData from "@/lib/marketDataClient";
import type { ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
const restores: (() => void)[] = [];
const moderation: ModerationOpts = { userDid: "did:plc:viewer", prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
let queries: string[] = [];
let safety: ModerationOpts = moderation;
beforeEach(() => {
  queries = []; safety = moderation;
  const fakeOAuth = { did: moderation.userDid } as unknown as OAuthSession;
  const spies = [
    spyOn(auth, "useAuth").mockReturnValue({ session: { did: moderation.userDid }, getOAuthSession: () => fakeOAuth } as ReturnType<typeof auth.useAuth>),
    spyOn(catalog, "useBlueskySocialCatalog").mockImplementation(() => ({ data: { moderation: safety } } as unknown as ReturnType<typeof catalog.useBlueskySocialCatalog>)),
    spyOn(discovery, "useSocialExplore").mockImplementation((query, _kind, safety) => {
      if (safety) { expect(_kind).toBe("typeahead"); queries.push(query); }
      return { data: { pages: [{ actors: [{ did: "did:plc:alice", handle: "alice.test", displayName: "Alice" }, { did: "did:plc:bob", handle: "bob.test", displayName: "Bob" }, { did: "did:plc:blocked", handle: "blocked.test", displayName: "Blocked", viewer: { blocking: "at://did:plc:viewer/app.bsky.graph.block/example" } }] }] } } as unknown as ReturnType<typeof discovery.useSocialExplore>;
    }),
    spyOn(marketData, "searchMarketSymbols").mockImplementation(async (_session, q) => {
      if (q.toLowerCase().startsWith("nv")) {
        return [
          {
            ticker: "NVDA",
            name: "NVIDIA Corporation",
            exchange: "NASDAQ",
            assetType: "Stock",
            quote: { ticker: "NVDA", price: 138.42, previousClose: 135.16, change: 3.26, changePercent: 2.41, asOf: "2026-12-09T19:00:00Z", marketOpen: true, stale: false },
          },
          { ticker: "NVO", name: "Novo Nordisk A/S", exchange: "NYSE", assetType: "Stock" },
        ];
      }
      return [];
    }),
  ];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
  const original = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (callback: FrameRequestCallback) => { callback(0); return 0; } });
  restores.push(() => { if (original) Object.defineProperty(globalThis, "requestAnimationFrame", original); else Reflect.deleteProperty(globalThis, "requestAnimationFrame"); });
});
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function Field({ recipient = false }: { recipient?: boolean }) {
  const [text, setText] = useState("");
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}><SocialPeopleTextField recipient={recipient} aria-label="Draft" value={text} onValueChange={setText} /></QueryClientProvider>;
}
it("debounces and inserts a keyboard-selected mention without sending", async () => {
  render(<Field />);
  const input = screen.getByLabelText("Draft");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Hi @al", selectionStart: 6 } });
  expect(queries).toEqual([]);
  await screen.findByRole("option", { name: "Alice @alice.test" });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect((input as HTMLTextAreaElement).value).toBe("Hi @bob.test ");
  expect(screen.queryByRole("listbox")).toBeNull();
});
it("uses the same picker for a recipient and Escape dismisses it", async () => {
  render(<Field recipient />);
  const input = screen.getByLabelText("Draft");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "alice", selectionStart: 5 } });
  await screen.findByRole("option", { name: "Alice @alice.test" });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.change(input, { target: { value: "alic", selectionStart: 4 } });
  fireEvent.click(await screen.findByRole("option", { name: "Alice @alice.test" }));
  await waitFor(() => expect((input as HTMLInputElement).value).toBe("alice.test"));
});

it("excludes blocked people and stale account moderation from selection", async () => {
  const view = render(<Field recipient />);
  const input = screen.getByLabelText("Draft");
  fireEvent.focus(input); fireEvent.change(input, { target: { value: "al", selectionStart: 2 } });
  await screen.findByRole("option", { name: "Alice @alice.test" });
  expect(screen.getAllByRole("option")).toHaveLength(2);
  expect(screen.queryByRole("option", { name: "Blocked @blocked.test" })).toBeNull();
  view.unmount(); safety = { ...moderation, userDid: "did:plc:previous" }; queries = [];
  render(<Field recipient />);
  const next = screen.getByLabelText("Draft");
  fireEvent.focus(next); fireEvent.change(next, { target: { value: "al", selectionStart: 2 } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
  expect(screen.queryByRole("option")).toBeNull(); expect(queries).toEqual([]);
});

it.each(["metaKey", "ctrlKey"] as const)("leaves modified Enter to the composer while mention suggestions are open (%s)", async modifier => {
  const shortcut = mock((event: KeyboardEvent<HTMLTextAreaElement & HTMLInputElement>) => { void event; });
  render(<SocialPeopleTextField aria-label="Draft" value="Hi @al" onValueChange={() => {}} onKeyDown={shortcut} />);
  const input = screen.getByLabelText("Draft");
  await act(async () => {
    fireEvent.focus(input);
    fireEvent.select(input, { target: { selectionStart: 6 } });
  });
  await screen.findByRole("option", { name: "Alice @alice.test" });
  await act(async () => fireEvent.keyDown(input, { key: "Enter", [modifier]: true }));
  expect(shortcut).toHaveBeenCalledTimes(1);
  expect(shortcut.mock.calls[0][0].defaultPrevented).toBe(false);
  expect((input as HTMLTextAreaElement).value).toBe("Hi @al");
});

it("renders composer suggestions in-flow and inserts a keyboard-selected cashtag", async () => {
  render(<Field />);
  const input = screen.getByLabelText("Draft");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Watching $nv", selectionStart: 12 } });
  const option = await screen.findByRole("option", { name: "$NVDA NVIDIA Corporation" });
  expect(option.textContent).toContain("$138.42");
  const tray = option.closest("[role='listbox']")?.parentElement;
  expect(tray?.className).not.toContain("bottom-full");
  expect(tray?.className).not.toContain("absolute");
  fireEvent.keyDown(input, { key: "Enter" });
  expect((input as HTMLTextAreaElement).value).toBe("Watching $NVDA ");
  expect(screen.queryByRole("listbox")).toBeNull();
});
