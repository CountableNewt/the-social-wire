import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { SocialTerminologyProvider } from "@/hooks/useSocialTerminology";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import { FollowingSettings } from "@/components/Account/FollowingSettings";
import { SocialTerminologySettings } from "@/components/Account/SocialTerminologySettings";
import { SocialTerminologySync } from "@/components/SocialTerminologySync";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { COLLECTION_PREFERENCES, mergePreferencesRecord, type PreferencesRecord } from "@/lib/pdsClient";

const did = "did:plc:terminologysync";
const key = `the-social-wire.social-terminology.v1:${did}`;
const space = `at:space/${did}/app.thesocialwire.personal/self`;
const uri = `${space}/${did}/${COLLECTION_PREFERENCES}/self`;
const restores: (() => void)[] = [];
afterEach(() => {
  cleanup();
  restores.splice(0).forEach(restore => restore());
  window.localStorage.removeItem(key);
});

function fixture() {
  const oauth = { did } as unknown as OAuthSession;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const record = { uri, space, cid: "first", value: {
    ...mergePreferencesRecord({ showSocial: false }, null),
    socialTerminology: { post: "Poast", follower: "oomf", mutual: "Mutual" },
  } } as const;
  queries.setQueryData(accountPreferencesQueryKey(did), record);
  const client = personalSpaceClient(oauth);
  const read = spyOn(client, "getPreferencesIfSupported").mockResolvedValue(record);
  const write = spyOn(client, "putRecord").mockImplementation(async (_, __, value) => ({ uri, space, cid: "saved", value }));
  const create = spyOn(client, "createRecord").mockResolvedValue({ uri, cid: "created" });
  const ensure = spyOn(client, "ensure").mockResolvedValue(space);
  restores.push(() => { queries.clear(); auth.mockRestore(); read.mockRestore(); write.mockRestore(); create.mockRestore(); ensure.mockRestore(); });
  const mount = () => render(<QueryClientProvider client={queries}><SocialTerminologyProvider>
    <SocialTerminologySync /><SocialTerminologySettings /><FollowingSettings />
  </SocialTerminologyProvider></QueryClientProvider>);
  return { mount, record, read, write, create };
}

it("hydrates from a Space and merges only edited terms with the latest private preferences", async () => {
  const f = fixture();
  f.mount();
  await screen.findByText("1 Poast · 2 oomfs · 3 Mutuals");
  expect(f.write).not.toHaveBeenCalled();
  const remote = { ...f.record.value, socialTerminology: { ...f.record.value.socialTerminology, post: "Skeet" } };
  f.read.mockResolvedValue({ ...f.record, value: remote });
  fireEvent.click(screen.getByRole("radio", { name: "moots" }));
  await screen.findByText("1 Skeet · 2 oomfs · 3 moots");
  const saved = f.write.mock.calls[0]![2] as PreferencesRecord;
  expect(saved.showSocial).toBe(false);
  expect(saved.socialTerminology).toEqual({ post: "Skeet", follower: "oomf", mutual: "moot" });
  expect(mergePreferencesRecord({ showSocial: true }, saved).socialTerminology).toEqual(saved.socialTerminology);
  expect(screen.queryByRole("status")).toBeNull();
  f.read.mockResolvedValue(f.record);
  act(() => window.dispatchEvent(new window.Event("online")));
  await screen.findByText("1 Poast · 2 oomfs · 3 Mutuals");
  expect(f.write).toHaveBeenCalledTimes(1);
});

it("retains an offline edit across reload and creates only a private record on recovery", async () => {
  const f = fixture();
  f.read.mockResolvedValue(undefined);
  const view = f.mount();
  fireEvent.click(screen.getByRole("radio", { name: "Skeets" }));
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(f.write).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
  view.unmount();
  f.read.mockResolvedValue(null);
  f.mount();
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect((f.create.mock.calls[0]![2] as PreferencesRecord).socialTerminology).toEqual({ post: "Skeet" });
});

it("defaults Following to on, queues an offline opt-out, and preserves it across preference writes", async () => {
  const f = fixture();
  f.read.mockResolvedValue(undefined);
  const view = f.mount();
  for (const name of ["HTMLElement", "HTMLInputElement", "Element", "Node", "PointerEvent"] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
    restores.push(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : Reflect.deleteProperty(globalThis, name));
  }
  const toggle = () => screen.getByRole("switch", { name: "Saved Feed Posts" });
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle());
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(f.write).not.toHaveBeenCalled();
  view.unmount();
  f.read.mockResolvedValue(f.record);
  f.mount();
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
  const saved = f.write.mock.calls[0]![2] as PreferencesRecord;
  expect(saved.savedFeedPosts).toBe(false);
  expect(saved.socialTerminology).toEqual(f.record.value.socialTerminology);
  expect(mergePreferencesRecord({ showSocial: true }, saved).savedFeedPosts).toBe(false);
});
