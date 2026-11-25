import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as OAuth from "@/lib/auth";
import * as PDS from "@/hooks/usePDSClient";
import { READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";
import { LATR_REPO_OAUTH_SCOPES } from "@/lib/latrCollections";
import { LatrBookmarksClient, LATR_BOOKMARK_CONTRACT_VERSION } from "@/lib/latrBookmarks";
import { SemblePDSClient } from "@/lib/semblePdsClient";
import { useSaveHttpsReadLaterMutation, useArchiveHttpsReadLaterMutation, useLatrMergedHttpsSaves } from "@/hooks/useLatrSaved";
import { useSaveToSembleMutation } from "@/hooks/useSembleReadLater";
import type { MergedLatrSave, PDSClient } from "@/lib/pdsClient";
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function fixture(initial = READER_OAUTH_SCOPES) {
  let scope = initial;
  const oauth = { did: "did:plc:reader", fetchHandler: fetch, getTokenInfo: async () => ({ scope }) } as unknown as OAuthSession;
  const primary = { did: oauth.did };
  const pds = {} as PDSClient;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: primary, getOAuthSession: () => oauth, oauthSessionReloadSeq: 0 } as unknown as ReturnType<typeof Auth.useAuth>);
  const client = spyOn(PDS, "usePDSClient").mockReturnValue(pds);
  const approve = spyOn(OAuth, "ensureFeatureScopes").mockResolvedValue(undefined);
  restores.push(() => auth.mockRestore(), () => client.mockRestore(), () => approve.mockRestore());
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  function wrapper({ children }: { children: ReactNode }) { return <QueryClientProvider client={qc}>{children}</QueryClientProvider>; }
  return { wrapper, oauth, approve, grant: (next: string) => { scope = next; } };
}
it("L@tr save requests Read Later on the user mutation and never sends a write before approval", async () => {
  const f = fixture();
  const save = spyOn(LatrBookmarksClient.prototype, "save").mockResolvedValue({} as MergedLatrSave);
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveHttpsReadLaterMutation(), { wrapper: f.wrapper });
  expect(f.approve).not.toHaveBeenCalled();
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(f.approve).toHaveBeenCalledWith(f.oauth, "readLater");
  expect(save).not.toHaveBeenCalled();
  f.approve.mockImplementation(async () => { f.grant(READER_OAUTH_SCOPES + " " + LATR_REPO_OAUTH_SCOPES.join(" ")); });
  await act(async () => { await result.current.mutateAsync({ url: "https://example.test/article" }); });
  expect(save).toHaveBeenCalledTimes(1);
});
it("L@tr archive honors an existing metadata-update grant without asking for unrelated Read Later scopes", async () => {
  const f = fixture("atproto repo:link.latr.bookmarks.metadata?action=update");
  const key = `the-social-wire.latr-migration.${LATR_BOOKMARK_CONTRACT_VERSION}.${f.oauth.did}`;
  window.localStorage.setItem(key, "complete");
  restores.push(() => window.localStorage.removeItem(key));
  const archive = spyOn(LatrBookmarksClient.prototype, "setState").mockResolvedValue(undefined);
  restores.push(() => archive.mockRestore());
  const { result } = renderHook(() => useArchiveHttpsReadLaterMutation(), { wrapper: f.wrapper });
  await act(async () => { await result.current.mutateAsync("at://did:plc:reader/link.latr.bookmarks.metadata/item"); });
  expect(f.approve).not.toHaveBeenCalled();
  expect(archive).toHaveBeenCalledTimes(1);
});
it("Semble save asks only from the explicit mutation and waits for its record permissions", async () => {
  const f = fixture();
  const save = spyOn(SemblePDSClient.prototype, "saveUrl").mockResolvedValue({ card: { uri: "card", cid: "c" }, link: { uri: "link", cid: "l" }, normalizedUrl: "https://example.test/article" });
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveToSembleMutation("at://did:plc:reader/network.cosmik.collection/read"), { wrapper: f.wrapper });
  expect(f.approve).not.toHaveBeenCalled();
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(f.approve).toHaveBeenCalledWith(f.oauth, "semble");
  expect(save).not.toHaveBeenCalled();
  f.grant("atproto repo:network.cosmik.card?action=create repo:network.cosmik.collectionLink?action=create");
  await act(async () => { await result.current.mutateAsync({ url: "https://example.test/article" }); });
  expect(save).toHaveBeenCalledTimes(1);
});

it("metadata-only Save still asks for canonical bookmark permission after migration", async () => {
  const f = fixture("atproto include:link.latr.authFull");
  const key = `the-social-wire.latr-migration.${LATR_BOOKMARK_CONTRACT_VERSION}.${f.oauth.did}`;
  window.localStorage.setItem(key, "complete");
  restores.push(() => window.localStorage.removeItem(key));
  const save = spyOn(LatrBookmarksClient.prototype, "save").mockResolvedValue({} as MergedLatrSave);
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveHttpsReadLaterMutation(), { wrapper: f.wrapper });
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(f.approve).toHaveBeenCalledWith(f.oauth, "readLater");
  expect(save).not.toHaveBeenCalled();
});
it("background legacy migration cannot write or open consent with a reader-only grant", async () => {
  const f = fixture();
  const migrate = spyOn(LatrBookmarksClient.prototype, "migratePage").mockRejectedValue(new Error("Unexpected migration"));
  restores.push(() => migrate.mockRestore());
  const { result } = renderHook(() => useLatrMergedHttpsSaves(), { wrapper: f.wrapper });
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(f.approve).not.toHaveBeenCalled();
  expect(migrate).not.toHaveBeenCalled();
});
