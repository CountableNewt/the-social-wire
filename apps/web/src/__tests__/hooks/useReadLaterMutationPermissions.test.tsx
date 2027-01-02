import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Toaster } from "@/components/shared/Toaster";
import { StandardSiteArticleCard } from "@/components/Social/StandardSiteArticleCard";
import { StandardSiteReadLaterButton } from "@/components/Social/StandardSiteReadLaterButton";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import * as Auth from "@/hooks/useAuth";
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
  restores.push(() => auth.mockRestore(), () => client.mockRestore());
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  function wrapper({ children }: { children: ReactNode }) { return <QueryClientProvider client={qc}>{children}</QueryClientProvider>; }
  return { wrapper, oauth, qc, grant: (next: string) => { scope = next; } };
}
it("L@tr save relies on PDS authorization and only retries on an explicit new mutation", async () => {
  const f = fixture();
  const save = spyOn(LatrBookmarksClient.prototype, "save").mockResolvedValue({} as MergedLatrSave).mockRejectedValueOnce(new Error("PDS Forbidden"));
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveHttpsReadLaterMutation(), { wrapper: f.wrapper });
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(save).toHaveBeenCalledTimes(1);
  f.grant(READER_OAUTH_SCOPES + " " + LATR_REPO_OAUTH_SCOPES.join(" "));
  await act(async () => { await result.current.mutateAsync({ url: "https://example.test/article" }); });
  expect(save).toHaveBeenCalledTimes(2);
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
  expect(archive).toHaveBeenCalledTimes(1);
});
it("Semble save leaves authorization to the PDS and preserves denied mutations", async () => {
  const f = fixture();
  const save = spyOn(SemblePDSClient.prototype, "saveUrl").mockResolvedValue({ card: { uri: "card", cid: "c" }, link: { uri: "link", cid: "l" }, normalizedUrl: "https://example.test/article" }).mockRejectedValueOnce(new Error("PDS Forbidden"));
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveToSembleMutation("at://did:plc:reader/network.cosmik.collection/read"), { wrapper: f.wrapper });
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(save).toHaveBeenCalledTimes(1);
  f.grant("atproto repo:network.cosmik.card?action=create repo:network.cosmik.collectionLink?action=create");
  await act(async () => { await result.current.mutateAsync({ url: "https://example.test/article" }); });
  expect(save).toHaveBeenCalledTimes(2);
});

it("metadata-only Save preserves an actual PDS denial after migration", async () => {
  const f = fixture("atproto include:link.latr.authFull");
  const key = `the-social-wire.latr-migration.${LATR_BOOKMARK_CONTRACT_VERSION}.${f.oauth.did}`;
  window.localStorage.setItem(key, "complete");
  restores.push(() => window.localStorage.removeItem(key));
  const save = spyOn(LatrBookmarksClient.prototype, "save").mockResolvedValue({} as MergedLatrSave).mockRejectedValueOnce(new Error("PDS Forbidden"));
  restores.push(() => save.mockRestore());
  const { result } = renderHook(() => useSaveHttpsReadLaterMutation(), { wrapper: f.wrapper });
  await act(async () => { await expect(result.current.mutateAsync({ url: "https://example.test/article" })).rejects.toThrow(); });
  expect(save).toHaveBeenCalledTimes(1);
});
it("background migration lets the PDS deny its request once without opening OAuth", async () => {
  const f = fixture();
  const migrate = spyOn(LatrBookmarksClient.prototype, "migratePage").mockRejectedValue(new Error("PDS Forbidden"));
  restores.push(() => migrate.mockRestore());
  const { result } = renderHook(() => useLatrMergedHttpsSaves(), { wrapper: f.wrapper });
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(migrate).toHaveBeenCalledTimes(1);
});

for (const service of ["latr-link", "semble"] as const) {
  it(`saves the Standard.site article to the selected ${service} service only once`, async () => {
    const f = fixture();
    const metadata = {
      documentUri: "at://did:plc:author/site.standard.document/story",
      publicationUri: "at://did:plc:author/site.standard.publication/main",
      authorDid: "did:plc:author", publicationName: "Example", publicationUrl: "https://example.test",
      articleUrl: "https://example.test/article", title: "Article", description: "Summary",
    };
    const collectionUri = "at://did:plc:reader/network.cosmik.collection/read";
    f.qc.setQueryData(accountPreferencesQueryKey(f.oauth.did), {
      uri: `at://${f.oauth.did}/app.thesocialwire.preferences/self`,
      value: { readLaterService: service, readLaterConnections: { semble: { collectionUri } } },
    });
    const latr = spyOn(LatrBookmarksClient.prototype, "save").mockResolvedValue({} as MergedLatrSave);
    const lookup = spyOn(LatrBookmarksClient.prototype, "getBySubject").mockResolvedValue(undefined);
    restores.push(() => lookup.mockRestore());
    const list = spyOn(LatrBookmarksClient.prototype, "listAll").mockResolvedValue([]);
    const semble = spyOn(SemblePDSClient.prototype, "saveUrl").mockResolvedValue({
      card: { uri: "card", cid: "c" }, link: { uri: "link", cid: "l" }, normalizedUrl: metadata.articleUrl,
    });
    restores.push(() => latr.mockRestore(), () => semble.mockRestore(), () => list.mockRestore(), () => f.qc.clear());
    render(<><Toaster /><StandardSiteArticleCard metadata={metadata} readLaterAction={<StandardSiteReadLaterButton metadata={metadata} />} /></>, { wrapper: f.wrapper });
    const button = screen.getByRole("button", { name: "Read Later" });
    expect(button.previousElementSibling).toBe(screen.getByRole("link", { name: "Open Article" }));
    expect(list).not.toHaveBeenCalled();
    if (service === "latr-link") {
      await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
      lookup
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ subjectUri: metadata.articleUrl, state: "unread" } as MergedLatrSave);

      latr.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("lost response"));
      fireEvent.click(button);
      await screen.findByRole("alert");
      latr.mockClear();
    }
    fireEvent.click(button);
    fireEvent.click(button);
    expect((await screen.findByRole("button", { name: "Saved" }) as HTMLButtonElement).disabled).toBe(true);
    if (service === "semble") {
      expect(semble).toHaveBeenCalledTimes(1);
      expect(semble).toHaveBeenCalledWith({ collectionUri, url: metadata.articleUrl });
      expect(latr).not.toHaveBeenCalled();
    } else {
      expect(latr).toHaveBeenCalledTimes(1);
      expect(latr.mock.calls[0][0]).toBe(metadata.articleUrl);
      expect(semble).not.toHaveBeenCalled();
    }
  });
}

for (const [state, label] of [["unread", "Saved"], ["archived", "Archived"]] as const) {
  it(`shares the ${label} status across Standard.site cards without loading the library`, async () => {
    const f = fixture();
    const metadata = {
      documentUri: "at://did:plc:author/site.standard.document/story",
      publicationUri: "at://did:plc:author/site.standard.publication/main",
      authorDid: "did:plc:author", publicationName: "Example", publicationUrl: "https://example.test",
      articleUrl: "https://example.test/article", title: "Article", description: "Summary",
    };
    f.qc.setQueryData(accountPreferencesQueryKey(f.oauth.did), { uri: `at://${f.oauth.did}/app.thesocialwire.preferences/self`, value: { readLaterService: "latr-link" } });
    const lookup = spyOn(LatrBookmarksClient.prototype, "getBySubject")
      .mockResolvedValue({ subjectUri: metadata.articleUrl, state } as MergedLatrSave);
    const list = spyOn(LatrBookmarksClient.prototype, "listAll").mockResolvedValue([]);
    restores.push(() => lookup.mockRestore(), () => list.mockRestore(), () => f.qc.clear());
    render(<><StandardSiteReadLaterButton metadata={metadata} /><StandardSiteReadLaterButton metadata={metadata} /></>, { wrapper: f.wrapper });
    const buttons = await screen.findAllByRole("button", { name: label });
    expect(buttons).toHaveLength(2);
    expect(buttons.every(button => button.hasAttribute("disabled"))).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(metadata.articleUrl);
    expect(list).not.toHaveBeenCalled();
  });
}
