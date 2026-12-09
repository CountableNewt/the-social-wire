import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Network from "@/lib/atprotoNetwork";
import * as Chat from "@/lib/blueskyChatClient";
import * as Discovery from "@/lib/blueskySocialDiscoveryClient";
import * as Sessions from "@/lib/brandAccounts/brandAccountSessions";
import { setIncludeBrandNotifications } from "@/lib/brandAccounts/brandNotificationPreferences";
import { useSocialUnreadCounts } from "@/hooks/useSocialUnreadCounts";

const owner = "did:plc:owner";
const counts: Record<string, number> = { [owner]: 2, "did:plc:brand": 3, "did:plc:second": 4 };
let client: QueryClient;
const restores: (() => void)[] = [];
function Wrapper({ children }: { children: ReactNode }) { return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }

beforeEach(() => {
  window.localStorage.clear();
  const flag = process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "true";
  restores.push(() => { if (flag === undefined) delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; else process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = flag; });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: owner }, getOAuthSession: () => ({ did: owner }) as unknown as OAuthSession, oauthSessionReloadSeq: 0 }) as ReturnType<typeof Auth.useAuth>); restores.push(() => auth.mockRestore());
  const network = spyOn(Network, "getAtprotoNetwork").mockReturnValue({ publicAppView: "https://appview.test", plcDirectory: "https://plc.test", handleResolver: "https://appview.test", appViewDid: "did:web:appview.test" }); restores.push(() => network.mockRestore());
  const messages = spyOn(Chat, "getBlueskyMessageUnread"); restores.push(() => messages.mockRestore());
  const list = spyOn(Sessions, "listBrandAccounts").mockReturnValue(["did:plc:brand", "did:plc:second"]); restores.push(() => list.mockRestore());
  const restore = spyOn(Sessions, "restoreBrandAccount").mockImplementation(async (_owner, brand) => ({ did: brand }) as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  const unread = spyOn(Discovery, "getSocialNotificationUnread").mockImplementation(async session => counts[session.did] ?? 0); restores.push(() => unread.mockRestore());
});
afterEach(() => { cleanup(); client.clear(); restores.splice(0).reverse().forEach(restore => restore()); });

it("adds delegated account unread notifications to the sidebar badge", async () => {
  const { result } = renderHook(useSocialUnreadCounts, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.notificationCount).toBe(9));
  expect(client.getQueryData<number>(["brandAccounts", owner, "did:plc:brand", "notificationUnread"])).toBe(3);
});

it("follows the Include Delegated Accounts toggle without a remount", async () => {
  const { result } = renderHook(useSocialUnreadCounts, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.notificationCount).toBe(9));
  act(() => { setIncludeBrandNotifications(owner, false); });
  await waitFor(() => expect(result.current.notificationCount).toBe(2));
  act(() => { setIncludeBrandNotifications(owner, true); });
  await waitFor(() => expect(result.current.notificationCount).toBe(9));
});

it("refreshes a delegated notification list when its unread count rises", async () => {
  const listKey = ["brandAccounts", owner, "did:plc:brand", 0, "notifications"];
  client.setQueryData(listKey, { pages: [], pageParams: [] });
  const { result } = renderHook(useSocialUnreadCounts, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.notificationCount).toBe(9));
  expect(client.getQueryState(listKey)?.isInvalidated).toBe(false);
  counts["did:plc:brand"] = 5;
  await act(async () => { await client.invalidateQueries({ queryKey: ["brandAccounts", owner, "did:plc:brand", "notificationUnread"] }); });
  await waitFor(() => expect(result.current.notificationCount).toBe(11));
  await waitFor(() => expect(client.getQueryState(listKey)?.isInvalidated).toBe(true));
  counts["did:plc:brand"] = 3;
});

it("omits a delegated account whose count fails instead of showing a stale total", async () => {
  counts["did:plc:second"] = -1;
  const unread = spyOn(Discovery, "getSocialNotificationUnread").mockImplementation(async session => { if (session.did === "did:plc:second") throw new Error("Expired"); return counts[session.did] ?? 0; }); restores.push(() => unread.mockRestore());
  const { result } = renderHook(useSocialUnreadCounts, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.notificationCount).toBe(5));
  counts["did:plc:second"] = 4;
});
