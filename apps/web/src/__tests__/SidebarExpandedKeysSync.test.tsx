import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { SidebarChromeProvider, useSidebarChrome } from "@/contexts/SidebarChromeContext";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import { SIDEBAR_EXPANDED_KEYS_STORAGE_KEY as key, loadSidebarExpandedKeys } from "@/lib/sidebarExpandedKeysStorage";
import { SidebarExpandedKeysSync } from "@/components/SidebarExpandedKeysSync";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { COLLECTION_PREFERENCES, mergePreferencesRecord, type PreferencesRecord } from "@/lib/pdsClient";

const did = "did:plc:sidebarsync";

const space = `at:space/${did}/app.thesocialwire.personal/self`;
const uri = `${space}/${did}/${COLLECTION_PREFERENCES}/self`;
const restores: (() => void)[] = [];
afterEach(() => {
  cleanup();
  restores.splice(0).forEach(restore => restore());
  window.localStorage.removeItem(key);
});

function Toggle() {
  const { sidebarExpandedKeys, toggleSidebarExpandedKey } = useSidebarChrome();
  return <><button onClick={() => toggleSidebarExpandedKey("folder:test")}>
    {sidebarExpandedKeys.has("folder:test") ? "Collapse" : "Expand"}
  </button><button onClick={() => toggleSidebarExpandedKey("folder:optimistic-folder-123")}>Temporary</button></>;
}

function fixture() {
  const oauth = { did } as unknown as OAuthSession;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const record = { uri, space, cid: "first", value: {
    ...mergePreferencesRecord({ showSocial: false }, null),
    sidebarExpandedKeys: ["folder:test"] as string[],
  } } as const;
  queries.setQueryData(accountPreferencesQueryKey(did), record);
  const client = personalSpaceClient(oauth);
  const read = spyOn(client, "getPreferencesIfSupported").mockResolvedValue(record);
  const write = spyOn(client, "putRecord").mockImplementation(async (_, __, value) => ({ uri, space, cid: "saved", value }));
  const create = spyOn(client, "createRecord").mockResolvedValue({ uri, cid: "created" });
  const ensure = spyOn(client, "ensure").mockResolvedValue(space);
  restores.push(() => { queries.clear(); auth.mockRestore(); read.mockRestore(); write.mockRestore(); create.mockRestore(); ensure.mockRestore(); });
  const mount = () => render(<QueryClientProvider client={queries}><SidebarChromeProvider>
    <SidebarExpandedKeysSync /><Toggle />
  </SidebarChromeProvider></QueryClientProvider>);
  return { queries, mount, record, read, write, create };
}

it("hydrates privately and merges a collapse with newer native keys", async () => {
  const f = fixture();
  f.mount();
  const button = await screen.findByText("Collapse");
  expect(f.write).not.toHaveBeenCalled();
  const remote = { ...f.record.value, sidebarExpandedKeys: ["folder:test", "__sidebar_feed:following", "folder:other"] };
  f.read.mockResolvedValue({ ...f.record, value: remote });
  fireEvent.click(button);
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
  const saved = f.write.mock.calls[0]![2] as PreferencesRecord;
  expect(saved.showSocial).toBe(false);
  expect(saved.sidebarExpandedKeys).toEqual(["__sidebar_feed:following", "folder:other"]);
  expect(loadSidebarExpandedKeys(window.localStorage, did)).toEqual(new Set(saved.sidebarExpandedKeys));
});

it("retains a fully collapsed offline edit on reload and creates only in Space", async () => {
  const f = fixture();
  f.read.mockResolvedValue(undefined);
  const view = f.mount();
  fireEvent.click(await screen.findByText("Collapse"));
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(f.write).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
  view.unmount();
  f.read.mockResolvedValue(null);
  f.mount();
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect((f.create.mock.calls[0]![2] as PreferencesRecord).sidebarExpandedKeys).toEqual([]);
  expect(loadSidebarExpandedKeys(window.localStorage, did)).toEqual(new Set());
});

it("keeps optimistic folders local without blocking other edits", async () => {
  const f = fixture();
  f.read.mockResolvedValue(null);
  f.mount();
  const button = await screen.findByText("Collapse");
  fireEvent.click(screen.getByText("Temporary"));
  fireEvent.click(button);
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect((f.create.mock.calls[0]![2] as PreferencesRecord).sidebarExpandedKeys).toEqual([]);
  expect(loadSidebarExpandedKeys(window.localStorage, did)).toEqual(new Set(["folder:optimistic-folder-123"]));
});

it("migrates an explicitly collapsed browser sidebar before the first toggle", async () => {
  const f = fixture();
  window.localStorage.setItem(key, JSON.stringify({ [did]: [] }));
  f.queries.setQueryData(accountPreferencesQueryKey(did), null);
  f.read.mockResolvedValue(null);
  f.mount();
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect((f.create.mock.calls[0]![2] as PreferencesRecord).sidebarExpandedKeys).toEqual([]);
});
