import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as OAuth from "@/lib/auth";
import * as Proto from "@/lib/atprotoClient";
import { AT_PROTO_OAUTH_METADATA_SCOPES, AT_PROTO_OAUTH_SCOPES, FORGE_STAR_SCOPES } from "@/lib/atprotoOAuthScopes";
import { Toaster } from "@/components/shared/Toaster";
import { ForgeStarButton } from "@/components/Social/ForgeEmbed/ForgeStarButton";
import type { ForgeRepoEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { forgeStarTarget, listForgeStars } from "@/lib/forgeEmbed/forgeStars";
import { readProgressiveOAuthIntent } from "@/lib/progressiveOAuthIntent";

const did = "did:plc:viewer";
const repoDid = "did:plc:repo";
const ownerDid = "did:plc:owner";
const repoKey = "3n44sv7nyggjk";
const tangled: ForgeRepoEmbed = {
  provider: "tangled", kind: "repo", href: "https://tangled.org/alice.test/demo",
  repoUri: `at://${repoDid}/org.tangled.repo.manifest/self`, ownerHandle: "alice.test", ownerDid,
  name: "demo", topics: [], languages: [], stars: 2,
};
const knotless: ForgeRepoEmbed = {
  ...tangled, provider: "knotless", href: "https://knotless.dev/alice.test/demo",
  repoUri: `at://${ownerDid}/dev.knotless.repo/demo`, repoKey,
};
const cleanupFns: (() => void)[] = [];
afterEach(() => {
  cleanup();
  cleanupFns.splice(0).reverse().forEach(fn => fn());
  mock.restore();
});

function fixture(data: ForgeRepoEmbed, granted = Object.values(FORGE_STAR_SCOPES).join(" ")) {
  const collection: keyof typeof FORGE_STAR_SCOPES = data.provider === "tangled" ? "org.tangled.feed.star" : "dev.knotless.star";
  const getTokenInfo = mock(async () => ({ scope: granted }));
  const oauth = { did, getTokenInfo } as unknown as OAuthSession;
  const auth = { session: { did }, getOAuthSession: () => oauth, oauthSessionReloadSeq: 0 } as unknown as ReturnType<typeof Auth.useAuth>;
  spyOn(Auth, "useOptionalAuth").mockReturnValue(auth);
  spyOn(Auth, "useAuth").mockReturnValue(auth);
  const listRecords = mock(async (): Promise<{ data: { records: unknown[]; cursor?: string } }> => ({ data: { records: [] } }));
  const createRecord = mock(async () => ({ data: { uri: `at://${did}/${collection}/3n44sv7nyggjm`, cid: "created" } }));
  const deleteRecord = mock(async () => ({}));
  spyOn(Proto, "createOAuthAgent").mockReturnValue({ com: { atproto: { repo: { listRecords, createRecord, deleteRecord } } } } as unknown as ReturnType<typeof Proto.createOAuthAgent>);
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  cleanupFns.push(() => cache.clear());
  const mount = () => render(<QueryClientProvider client={cache}><Toaster /><ForgeStarButton data={data} /></QueryClientProvider>);
  return { mount, oauth, getTokenInfo, listRecords, createRecord, deleteRecord, collection };
}

for (const data of [tangled, knotless]) {
  test(`stars and unstars a ${data.provider} repository in the viewer PDS`, async () => {
    const f = fixture(data);
    f.mount();
    const button = screen.getByRole("button", { name: "Star Repository" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(f.getTokenInfo).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(f.createRecord).toHaveBeenCalledTimes(1);
    expect(f.createRecord).toHaveBeenCalledWith({ repo: did, collection: f.collection, record: {
      $type: f.collection, createdAt: expect.any(String),
      subject: data.provider === "tangled" ? { $type: "org.tangled.feed.star#repo", identity: repoDid } : { uri: data.repoUri, key: repoKey },
    } });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"));
    expect(f.deleteRecord).toHaveBeenCalledWith({ repo: did, collection: f.collection, rkey: "3n44sv7nyggjm", swapRecord: "created" });
  });
}

test("uses stable Knotless identity across renames and removes only matching duplicates", async () => {
  const f = fixture(knotless);
  const row = (rkey: string, key: string, name: string) => ({
    uri: `at://${did}/dev.knotless.star/${rkey}`, cid: rkey,
    value: { $type: f.collection, subject: { uri: `at://${ownerDid}/dev.knotless.repo/${name}`, key } },
  });
  f.listRecords.mockResolvedValueOnce({ data: { cursor: "next", records: [row("3n44sv7nyggjq", "3n44sv7nyggjt", "demo")] } })
    .mockResolvedValueOnce({ data: { records: [row("3n44sv7nyggjr", repoKey, "old"), row("3n44sv7nyggjs", repoKey, "demo")] } });
  f.mount();
  fireEvent.click(await screen.findByRole("button", { name: "Unstar Repository" }));
  await waitFor(() => expect(f.deleteRecord).toHaveBeenCalledTimes(2));
  for (const rkey of ["3n44sv7nyggjr", "3n44sv7nyggjs"]) {
    expect(f.deleteRecord).toHaveBeenCalledWith({ repo: did, collection: f.collection, rkey, swapRecord: rkey });
  }
});

test("rejects incomplete or mismatched repo identities and foreign viewer records", async () => {
  expect(forgeStarTarget({ ...knotless, repoKey: undefined })).toBeUndefined();
  expect(forgeStarTarget({ ...knotless, ownerDid: did })).toBeUndefined();
  expect(forgeStarTarget({ ...tangled, repoUri: knotless.repoUri })).toBeUndefined();
  const f = fixture(tangled);
  f.listRecords.mockResolvedValueOnce({ data: { records: [{
    uri: `at://${ownerDid}/${f.collection}/${repoKey}`, cid: "foreign",
    value: { $type: f.collection, subject: forgeStarTarget(tangled)!.subject },
  }] } });
  await expect(listForgeStars(f.oauth, f.collection, new AbortController().signal)).rejects.toThrow("Invalid repository star reference");
});

test("requests optional consent for only the selected forge and never replays a public action", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  cleanupFns.push(() => {
    window.sessionStorage.clear();
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const f = fixture(tangled, "atproto repo:app.bsky.feed.like?action=create&action=delete");
  const signInRedirect = mock(async () => {});
  spyOn(OAuth, "getStoredOAuthDid").mockReturnValue(did);
  spyOn(OAuth, "getOAuthClient").mockResolvedValue({ clientMetadata: { client_id: "https://thesocialwire.app/client-metadata.json" }, signInRedirect } as unknown as Awaited<ReturnType<typeof OAuth.getOAuthClient>>);
  for (const scope of Object.values(FORGE_STAR_SCOPES)) {
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain(scope);
    expect(AT_PROTO_OAUTH_METADATA_SCOPES).toContain(scope);
  }
  f.mount();
  const button = screen.getByRole("button", { name: "Star Repository" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(signInRedirect).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(signInRedirect).toHaveBeenCalledTimes(1));
  expect(readProgressiveOAuthIntent()?.scope).toBe("atproto repo:app.bsky.feed.like?action=create&action=delete repo:org.tangled.feed.star?action=create&action=delete");
  expect(f.createRecord).not.toHaveBeenCalled();
});

test("reports a failed write and leaves the previous state intact", async () => {
  const f = fixture(tangled);
  f.createRecord.mockRejectedValueOnce(new Error("offline"));
  f.mount();
  const button = screen.getByRole("button", { name: "Star Repository" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t Update Star");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(f.createRecord).toHaveBeenCalledTimes(1);
});

test("an unavailable viewer star list retries the read before offering a write", async () => {
  const f = fixture(tangled);
  f.listRecords.mockRejectedValueOnce(new Error("offline"));
  f.mount();
  fireEvent.click(await screen.findByRole("button", { name: "Retry Loading Stars" }));
  await screen.findByRole("button", { name: "Star Repository" });
  expect(f.listRecords).toHaveBeenCalledTimes(2);
  expect(f.createRecord).not.toHaveBeenCalled();
  expect(f.getTokenInfo).not.toHaveBeenCalled();
});

test("repeated star page cursors never become successful empty viewer results", async () => {
  const f = fixture(tangled);
  f.listRecords.mockResolvedValue({ data: { records: [], cursor: "same" } });
  await expect(listForgeStars(f.oauth, f.collection, new AbortController().signal)).rejects.toThrow("Repeated repository star cursor");
  expect(f.listRecords).toHaveBeenCalledTimes(2);
});

test("maps PDS-resolved Space authority, default collections, and loopback client scopes back to declared metadata", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  cleanupFns.push(() => {
    window.sessionStorage.clear();
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const issuedGranted = [
    "atproto",
    `space:app.thesocialwire.personal?authority=${did}&collection=app.thesocialwire.folder&collection=app.thesocialwire.preferences&manage=create`,
    `space:app.thesocialwire.personal?authority=${did}&collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision`,
    `space:link.latr.personal?authority=${did}&collection=community.lexicon.bookmarks.bookmark&collection=link.latr.actor.preferences&collection=link.latr.bookmarks.metadata&manage=create`,
    "repo?collection=app.bsky.feed.like&collection=app.bsky.feed.post&action=create&action=delete",
  ].join(" ");
  const declaredClientScope = [
    "atproto",
    "space:app.thesocialwire.personal?manage=create",
    "space:app.thesocialwire.personal?collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision",
    "space:link.latr.personal?manage=create&collection=community.lexicon.bookmarks.bookmark&collection=link.latr.bookmarks.metadata&collection=link.latr.actor.preferences",
    "repo?collection=app.bsky.feed.post&collection=app.bsky.feed.like&action=create&action=delete",
    FORGE_STAR_SCOPES["org.tangled.feed.star"],
  ].join(" ");
  const f = fixture(tangled, issuedGranted);
  const signInRedirect = mock(async () => {});
  spyOn(OAuth, "getStoredOAuthDid").mockReturnValue(did);
  spyOn(OAuth, "getOAuthClient").mockResolvedValue({
    clientMetadata: { client_id: "https://thesocialwire.app/oauth-client-metadata.json", scope: declaredClientScope },
    signInRedirect,
  } as unknown as Awaited<ReturnType<typeof OAuth.getOAuthClient>>);
  f.mount();
  const button = screen.getByRole("button", { name: "Star Repository" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(signInRedirect).toHaveBeenCalledTimes(1));
  const requested = readProgressiveOAuthIntent()?.scope.split(/\s+/) ?? [];
  const declaredSet = new Set(declaredClientScope.split(/\s+/));
  expect(requested.every(scope => declaredSet.has(scope))).toBe(true);
  expect(requested).toContain("space:app.thesocialwire.personal?manage=create");
  expect(requested).toContain("repo?collection=app.bsky.feed.post&collection=app.bsky.feed.like&action=create&action=delete");
  expect(requested).toContain(FORGE_STAR_SCOPES["org.tangled.feed.star"]);
  expect(requested.some(scope => scope.includes(`authority=${did}`))).toBe(false);
});

test("keeps trailing action on the same row when star update fails", async () => {
  const f = fixture(tangled);
  f.createRecord.mockRejectedValueOnce(new Error("offline"));
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  cleanupFns.push(() => cache.clear());
  render(
    <QueryClientProvider client={cache}>
      <Toaster />
      <ForgeStarButton data={tangled} trailing={<button type="button">Clone</button>} />
    </QueryClientProvider>,
  );
  const starButton = screen.getByRole("button", { name: "Star Repository" }) as HTMLButtonElement;
  const cloneButton = screen.getByRole("button", { name: "Clone" });
  await waitFor(() => expect(starButton.disabled).toBe(false));
  fireEvent.click(starButton);
  const alert = await screen.findByRole("alert");
  expect(starButton.parentElement).toBe(cloneButton.parentElement);
  expect(alert.parentElement).not.toBe(starButton.parentElement);
});

test("failed star retries use a toast without adding an inline alert to every card", async () => {
  const f = fixture(tangled);
  f.listRecords.mockRejectedValue(new Error("offline"));
  f.mount();
  const retry = await screen.findByRole("button", { name: "Retry Loading Stars" });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(retry);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn’t Load Stars");
  expect(retry.parentElement?.contains(alert)).toBe(false);
  expect(f.createRecord).not.toHaveBeenCalled();
});
