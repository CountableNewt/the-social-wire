import { AppViewPreferenceSync } from "@/components/AppViewPreferenceSync";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import {
  appViewFromSettings, BLACKSKY_APPVIEW, BLUESKY_APPVIEW, getSelectedAppView,
  parseCustomAppViewInput, setSelectedAppView, pendingAppView,
} from "@/lib/appViewSelection";
import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { COLLECTION_PREFERENCES, mergePreferencesRecord, type PreferencesRecord } from "@/lib/pdsClient";

const did = "did:plc:terminologysync";
const key = `the-social-wire.appview.v1:${did}`;
const space = `at:space/${did}/app.thesocialwire.personal/self`;
const uri = `${space}/${did}/${COLLECTION_PREFERENCES}/self`;
const restores: (() => void)[] = [];
afterEach(() => {
  cleanup();
  restores.splice(0).forEach(restore => restore());
  window.localStorage.removeItem(key);
});

function fixture(scope = AT_PROTO_OAUTH_SCOPES) {
  const oauth = { did, getTokenInfo: async () => ({ scope }) } as unknown as OAuthSession;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const record = { uri, space, cid: "first", value: {
    ...mergePreferencesRecord({ showSocial: false }, null),
    socialSettings: { contentProviderProxy: "did:web:api.blacksky.community#bsky_appview", additionalLabelerDIDs: ["labeler"] },
  } } as const;
  queries.setQueryData(accountPreferencesQueryKey(did), record);
  const client = personalSpaceClient(oauth);
  const read = spyOn(client, "getPreferencesIfSupported").mockResolvedValue(record);
  const write = spyOn(client, "putRecord").mockImplementation(async (_, __, value) => ({ uri, space, cid: "saved", value }));
  const create = spyOn(client, "createRecord").mockResolvedValue({ uri, cid: "created" });
  const ensure = spyOn(client, "ensure").mockResolvedValue(space);
  restores.push(() => { queries.clear(); auth.mockRestore(); read.mockRestore(); write.mockRestore(); create.mockRestore(); ensure.mockRestore(); });
  const mount = () => render(<QueryClientProvider client={queries}><AppViewPreferenceSync /></QueryClientProvider>);
  return { mount, read, write, create, auth };
}

it("hydrates authorized Apple proxies without echoing and merges explicit Bluesky resets", async () => {
  const f = fixture();
  f.mount();
  await waitFor(() => expect(getSelectedAppView()).toEqual(BLACKSKY_APPVIEW));
  expect(pendingAppView(did)).toBe(false);
  act(() => { setSelectedAppView(BLUESKY_APPVIEW); });
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
  const saved = f.write.mock.calls[0]![2] as PreferencesRecord;
  expect(saved.showSocial).toBe(false);
  expect(saved.socialSettings).toEqual({
    contentProviderProxy: "did:web:api.bsky.app#bsky_appview", additionalLabelerDIDs: ["labeler"],
  });
});

it("ignores unauthorized remote providers and isolates pending selections by account", async () => {
  const f = fixture("atproto");
  const view = f.mount();
  await act(async () => {});
  expect(getSelectedAppView()).toEqual(BLUESKY_APPVIEW);
  act(() => { setSelectedAppView(BLACKSKY_APPVIEW); });
  view.unmount();
  f.auth.mockReturnValue({ session: { did: "did:plc:other" }, getOAuthSession: () => null } as ReturnType<typeof Auth.useAuth>);
  f.mount();
  expect(getSelectedAppView()).toEqual(BLUESKY_APPVIEW);
  expect(pendingAppView("did:plc:other")).toBe(false);
});

it("retains custom configuration through offline reload and creates only in a Space", async () => {
  const f = fixture();
  f.read.mockResolvedValue(undefined);
  const view = f.mount();
  const custom = parseCustomAppViewInput({ appViewDid: "did:web:custom.example", publicAppView: "https://read.example", label: "Custom" });
  act(() => { setSelectedAppView(custom); });
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(f.create).not.toHaveBeenCalled();
  view.unmount();
  f.read.mockResolvedValue(null);
  f.mount();
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect(appViewFromSettings((f.create.mock.calls[0]![2] as PreferencesRecord).socialSettings)).toEqual(custom);
  expect(appViewFromSettings({ contentProviderProxy: "http://bad#bsky_appview" })).toBeUndefined();
});
