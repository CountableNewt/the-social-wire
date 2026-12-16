import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { interpretLabelValueDefinition } from "@atproto/api";
import { SocialLabelList } from "@/components/Account/SocialLabelList";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as API from "@/lib/socialModerationClient";
import { useSocialModerationSettings } from "@/hooks/useSocialModerationSettings";
let viewer: string;
let oauth: string;
let client: QueryClient;
const restores: (() => void)[] = [];
function Wrapper({ children }: { children: ReactNode }) { return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }
beforeEach(() => {
  viewer = "did:plc:alice"; oauth = viewer;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: viewer }, getOAuthSession: () => ({ did: oauth }) as OAuthSession, oauthSessionReloadSeq: 0 } as ReturnType<typeof Auth.useAuth>));
  const settings = spyOn(API, "getSocialModerationSettings").mockResolvedValue({ labelers: [], moderation: { userDid: viewer, prefs: { labelers: [] } } } as unknown as Awaited<ReturnType<typeof API.getSocialModerationSettings>>);
  restores.push(() => auth.mockRestore(), () => settings.mockRestore());
});
afterEach(() => { cleanup(); client.clear(); restores.splice(0).reverse().forEach(restore => restore()); });

it("rejects stale OAuth identity before labeler writes", async () => {
  const write = spyOn(API, "changeSocialLabeler").mockResolvedValue(); restores.push(() => write.mockRestore());
  oauth = "did:plc:bob";
  const { result } = renderHook(() => useSocialModerationSettings(), { wrapper: Wrapper });
  await act(async () => { await expect(result.current.change.mutateAsync({ type: "subscribe", did: "did:plc:labeler" })).rejects.toThrow("account changed"); });
  await waitFor(() => expect(result.current.settings.isError).toBe(true));
  expect(write).not.toHaveBeenCalled();
});

it("resets previous catalog and timeline safety for only the affected viewer after writes", async () => {
  const write = spyOn(API, "changeSocialLabeler").mockResolvedValue(); restores.push(() => write.mockRestore());
  const oldCatalog = ["blueskySocial", viewer, "catalog"];
  const oldTimeline = ["blueskySocial", viewer, "timeline"];
  const otherCatalog = ["blueskySocial", "did:plc:bob", "catalog"];
  client.setQueryData(oldCatalog, { labels: "stale" });
  client.setQueryData(oldTimeline, { posts: "old" });
  client.setQueryData(otherCatalog, { labels: "other" });
  const { result } = renderHook(() => useSocialModerationSettings(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.settings.isSuccess).toBe(true));
  await act(async () => { await result.current.change.mutateAsync({ type: "subscribe", did: "did:plc:labeler" }); });
  await waitFor(() => expect(result.current.settings.isSuccess).toBe(true));
  expect(client.getQueryData(oldCatalog)).toBeUndefined();
  expect(client.getQueryData(oldTimeline)).toBeUndefined();
  expect(client.getQueryData<{ labels: string }>(otherCatalog)).toEqual({ labels: "other" });
});

it("uses a new query for account changes without displaying previous labeler settings", async () => {
  const { result, rerender } = renderHook(() => useSocialModerationSettings(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.settings.isSuccess).toBe(true));
  const next = spyOn(API, "getSocialModerationSettings").mockImplementation(() => new Promise(() => {})); restores.push(() => next.mockRestore());
  viewer = "did:plc:bob"; oauth = viewer;
  rerender();
  expect(result.current.settings.data).toBeUndefined();
});

it("keeps the profile and list mounted through label writes, rolls back errors and refreshes safety", async () => {
  const did = "did:plc:service";
  const labeler = { did, profile: { did, handle: "service.test" }, subscribed: true, mandatory: false,
    definitions: Array.from({ length: 12 }, (_, index) => interpretLabelValueDefinition({
      identifier: `tag-${index}`, blurs: "none", severity: "inform", defaultSetting: "warn",
      locales: [{ lang: "en", name: `Tag ${index}`, description: "" }],
    }, did)),
  };
  const moderation = { userDid: viewer, prefs: { adultContentEnabled: true, labels: {}, labelers: [{ did, labels: {} }], mutedWords: [], hiddenPosts: [] } };
  const load = spyOn(API, "getSocialModerationSettings").mockResolvedValue({ labelers: [labeler], moderation });
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const write = spyOn(API, "changeSocialLabeler").mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
  restores.push(() => load.mockRestore(), () => write.mockRestore());
  const catalogKey = ["blueskySocial", viewer, "catalog", "cache-v1"];
  const profileKey = ["blueskySocial", viewer, "profile", 0, did, [did]];
  const timelineKey = ["blueskySocial", viewer, "timeline"];
  client.setQueryData(profileKey, { did });
  client.setQueryData(timelineKey, { posts: ["old"] });
  client.setQueryData(catalogKey, { feeds: [], moderation: { ...moderation, labelerAvatars: { [did]: "old" } } });
  function Editor() {
    const { settings, change } = useSocialModerationSettings();
    const catalog = useQuery({ queryKey: catalogKey, staleTime: Infinity, queryFn: () => new Promise(() => {}) });
    if (!catalog.data || !settings.data) return <p>Loading</p>;
    return <SocialLabelList labeler={labeler} moderation={settings.data.moderation} busy={change.isPending}
      pending={change.isPending ? change.variables : undefined} onChange={change.mutate} />;
  }
  render(<Editor />, { wrapper: Wrapper });
  const search = await screen.findByRole("searchbox") as HTMLInputElement;
  fireEvent.change(search, { target: { value: "tag-11" } });
  const off = screen.getByRole("button", { name: "Off" });
  fireEvent.click(off);
  await waitFor(() => expect(off.getAttribute("aria-pressed")).toBe("true"));
  expect(moderation.prefs.labelers[0]?.labels).toEqual({});
  await act(async () => first.resolve());
  await waitFor(() => expect(off.getAttribute("aria-disabled")).toBe("false"));
  expect(screen.getByRole("button", { name: "Off" })).toBe(off);
  expect(off.getAttribute("aria-pressed")).toBe("true");
  expect(client.getQueryData<{ did: string }>(profileKey)).toEqual({ did });
  expect(client.getQueryData(timelineKey)).toBeUndefined();
  expect(client.getQueryData(catalogKey)).toMatchObject({ moderation: { prefs: { labelers: [{ did, labels: { "tag-11": "ignore" } }] } } });
  expect(client.getQueryData(catalogKey)).not.toHaveProperty("moderation.labelerAvatars");
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  await waitFor(() => expect(off.getAttribute("aria-pressed")).toBe("false"));
  await act(async () => second.reject(new Error("Save failed")));
  await waitFor(() => expect(off.getAttribute("aria-pressed")).toBe("true"));
  expect(screen.getByRole("searchbox")).toBe(search);
  expect(search.value).toBe("tag-11");
  expect(load).toHaveBeenCalledTimes(1);
});
