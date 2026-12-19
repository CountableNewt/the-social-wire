import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { VerificationSync } from "@/components/VerificationSync";
import { BrandNotificationSync } from "@/components/BrandNotificationSync";
import { includeBrandNotifications, setIncludeBrandNotifications } from "@/lib/brandAccounts/brandNotificationPreferences";
import { VERIFICATION_STORAGE_PREFIX, parseVerificationPreferences } from "@/lib/socialVerification";
import { mergeVerification, readVerificationCache } from "@/lib/verificationSync";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { COLLECTION_PREFERENCES, mergePreferencesRecord, type PreferencesRecord } from "@/lib/pdsClient";

const did = "did:plc:terminologysync";
const key = VERIFICATION_STORAGE_PREFIX + did;
const space = `at:space/${did}/app.thesocialwire.personal/self`;
const uri = `${space}/${did}/${COLLECTION_PREFERENCES}/self`;
const restores: (() => void)[] = [];
afterEach(() => {
  cleanup();
  restores.splice(0).forEach(restore => restore());
  window.localStorage.clear();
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
  const mount = () => render(<QueryClientProvider client={queries}>
    <VerificationSync /><BrandNotificationSync />
  </QueryClientProvider>);
  return { queries, mount, record, read, write, create };
}

const issuer = "did:web:verifier.test";
const settings = {
  trustedVerifierDIDs: [issuer], includesBlueskyVerification: false, verifiesJerry: false,
  verifierColors: { [issuer]: "#123456", bluesky: "#123abc" },
};
it("prefers existing private choices to browser settings without writing defaults", async () => {
  const f = fixture();
  window.localStorage.setItem(key, JSON.stringify({ trustedVerifierDIDs: [] }));
  f.queries.setQueryData(accountPreferencesQueryKey(did), {
    ...f.record, value: { ...f.record.value, verification: settings, socialSettings: { includeBrandNotifications: false } },
  });
  f.mount();
  await waitFor(() => expect(parseVerificationPreferences(window.localStorage.getItem(key))).toEqual(settings));
  expect(includeBrandNotifications(did)).toBe(false);
  const newer = { ...settings, includesBlueskyVerification: true };
  act(() => {
    window.localStorage.setItem(key, JSON.stringify({ ...newer, synced: true }));
    window.dispatchEvent(new window.StorageEvent("storage", { key }));
  });
  expect(parseVerificationPreferences(window.localStorage.getItem(key))).toEqual(newer);
  expect(f.write).not.toHaveBeenCalled();
});

it("migrates local badges once and preserves private settings through unrelated saves", async () => {
  const f = fixture();
  window.localStorage.setItem(key, JSON.stringify(settings));
  f.mount();
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
  const saved = f.write.mock.calls[0]![2] as PreferencesRecord;
  expect(saved.verification).toEqual(settings);
  expect(saved.socialTerminology).toEqual(f.record.value.socialTerminology);
  expect(mergePreferencesRecord({ showSocial: true }, saved).verification).toEqual(settings);
  f.read.mockResolvedValue({ ...f.record, value: saved });
  act(() => setIncludeBrandNotifications(did, false));
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(2));
  const next = f.write.mock.calls[1]![2] as PreferencesRecord;
  expect(next.verification).toEqual(settings);
  expect(next.socialSettings?.includeBrandNotifications).toBe(false);
});

it("keeps offline edits across reload until private creation succeeds", async () => {
  const f = fixture();
  window.localStorage.setItem(key, JSON.stringify({ ...settings, pendingFrom: { trustedVerifierDIDs: [] } }));
  f.read.mockResolvedValue(undefined);
  const view = f.mount();
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(f.create).not.toHaveBeenCalled();
  view.unmount();
  f.read.mockResolvedValue(null);
  f.mount();
  await waitFor(() => expect(f.create).toHaveBeenCalledTimes(1));
  expect((f.create.mock.calls[0]![2] as PreferencesRecord).verification).toEqual(settings);
  expect(readVerificationCache(window.localStorage.getItem(key)).base).toBeUndefined();
});

it("resets one color without losing another device's new verifier and color", () => {
  const local = readVerificationCache(JSON.stringify({ ...settings, pendingFrom: settings, verifierColors: { bluesky: "#123abc" } }));
  const remote = { ...settings, trustedVerifierDIDs: [issuer, "did:web:new.test"], verifierColors: { ...settings.verifierColors, bluesky: "#654321" } };
  expect(mergeVerification(local, remote)).toEqual({ ...remote, verifierColors: { bluesky: "#654321" } });
});
