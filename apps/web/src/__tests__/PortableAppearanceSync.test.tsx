import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Appearance from "@/hooks/useAppearance";
import * as PDS from "@/hooks/usePDSClient";
import * as Account from "@/hooks/useReadLaterPreferences";
import { PortableAppearanceSync } from "@/components/PortableAppearanceSync";
import { mergePreferencesRecord, type PDSClient, type PreferencesRecord, type RepoRecord } from "@/lib/pdsClient";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
const viewer = "did:plc:appearance";
const local: Required<NonNullable<PreferencesRecord["webAppearance"]>> = { theme: "system", lightSepia: false, darkCharcoal: false, font: "sans", fontFamily: "system", boldText: false, lowercaseUi: false, accentColor: "indigo", glowIntensity: 50, showCompanions: false };
const remote: NonNullable<PreferencesRecord["webAppearance"]> = { theme: "dark", font: "mono", fontFamily: "geist", boldText: true, lowercaseUi: true, accentColor: "teal", glowIntensity: 0, showCompanions: true };
function record(appearance?: PreferencesRecord["webAppearance"]): RepoRecord<PreferencesRecord> {
  return { uri: `at://${viewer}/app.thesocialwire.preferences/self`, cid: "preferences", value: mergePreferencesRecord({ ...(appearance ? { webAppearance: appearance } : {}), appleAppearance: { theme: "light", font: "rounded", accentColor: "purple", boldText: true }, showSocial: false }, null) };
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 340)); });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { resolve, promise }; }
function fixture(initial?: PreferencesRecord["webAppearance"]) {
  let current = { ...local }, oauth = { did: viewer } as unknown as OAuthSession;
  const setters = { setLightSepia: mock(() => {}), setDarkCharcoal: mock(() => {}), setTheme: mock(() => {}), setFont: mock(() => {}), setFontFamily: mock(() => {}), setLowercaseUi: mock(() => {}), setBoldText: mock(() => {}), setAccentColor: mock(() => {}), setGlowIntensity: mock(() => {}), setShowCompanions: mock(() => {}) };
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: oauth.did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>));
  const appearance = spyOn(Appearance, "useAppearance").mockImplementation(() => ({ ...current, computedTheme: "light", ...setters }));
  let authoritative = record(initial);
  const get = mock(async () => authoritative), upsert = mock(async (updates: Parameters<PDSClient["upsertPreferences"]>[0], previous?: RepoRecord<PreferencesRecord> | null) => {
    authoritative = { ...authoritative, value: mergePreferencesRecord(updates, previous?.value ?? authoritative.value) }; return authoritative;
  });
  const pds = { getPreferences: get, upsertPreferences: upsert } as unknown as PDSClient;
  const pdsHook = spyOn(PDS, "usePDSClient").mockReturnValue(pds);
  const account = spyOn(Account, "useAccountPreferences").mockImplementation(() => ({ data: record(oauth.did === viewer ? initial : undefined), isPending: false, isError: false } as ReturnType<typeof Account.useAccountPreferences>));
  restores.push(() => auth.mockRestore(), () => appearance.mockRestore(), () => pdsHook.mockRestore(), () => account.mockRestore());
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } }); restores.push(() => cache.clear());
  const node = () => <QueryClientProvider client={cache}><PortableAppearanceSync /></QueryClientProvider>;
  const view = render(node());
  return { get, upsert, setters, cache, setAuthoritative: (value: RepoRecord<PreferencesRecord>) => { authoritative = value; },
    update: (value: Partial<typeof current>) => { current = { ...current, ...value }; view.rerender(node()); },
    switchAccount: () => { oauth = { did: "did:plc:other" } as unknown as OAuthSession; view.rerender(node()); } };
}

test("remote platform appearance hydrates before any local defaults can be written", async () => {
  const f = fixture(remote); await settle();
  expect(f.setters.setTheme).toHaveBeenCalledWith("dark"); expect(f.setters.setFont).toHaveBeenCalledWith("mono");
  expect(f.setters.setFontFamily).toHaveBeenCalledWith("geist"); expect(f.setters.setBoldText).toHaveBeenCalledWith(true);
  expect(f.setters.setLowercaseUi).toHaveBeenCalledWith(true);
  expect(f.setters.setAccentColor).toHaveBeenCalledWith("teal");
  expect(f.setters.setGlowIntensity).toHaveBeenCalledWith(0);
  expect(f.setters.setShowCompanions).toHaveBeenCalledWith(true);
  expect(f.upsert).not.toHaveBeenCalled();
});
test("records saved before Theme Color hydrate the default accent without rewriting", async () => {
  const f = fixture({ theme: "dark", font: "mono", fontFamily: "geist", boldText: true }); await settle();
  expect(f.setters.setLightSepia).toHaveBeenCalledWith(false);
  expect(f.setters.setDarkCharcoal).toHaveBeenCalledWith(false);
  expect(f.setters.setLowercaseUi).toHaveBeenCalledWith(false);
  expect(f.setters.setAccentColor).toHaveBeenCalledWith("indigo");
  expect(f.upsert).not.toHaveBeenCalled();
});
test("system palettes hydrate and sync independently", async () => {
  const f = fixture({ ...local, lightSepia: true });
  expect(f.setters.setLightSepia).toHaveBeenCalledWith(true);
  expect(f.setters.setDarkCharcoal).toHaveBeenCalledWith(false);
  f.update({ lightSepia: true });
  await settle();
  expect(f.upsert).not.toHaveBeenCalled();
  f.update({ darkCharcoal: true });
  await settle();
  expect(f.upsert.mock.calls[0][0].webAppearance).toEqual({ ...local, lightSepia: true, darkCharcoal: true });
  f.update({ lightSepia: false });
  await settle();
  expect(f.upsert.mock.calls[1][0].webAppearance).toEqual({ ...local, darkCharcoal: true });
});
test("missing glow intensity hydrates at 50 without rewriting existing preferences", async () => {
  const f = fixture({ ...local, glowIntensity: undefined }); await settle();
  expect(f.setters.setGlowIntensity).toHaveBeenCalledWith(50);
  expect(f.upsert).not.toHaveBeenCalled();
});
test("glow intensity edits sync the complete web appearance", async () => {
  const f = fixture(local); f.update({ glowIntensity: 100 }); await settle();
  expect(f.upsert).toHaveBeenCalledTimes(1);
  expect(f.upsert.mock.calls[0][0].webAppearance).toEqual({ ...local, glowIntensity: 100 });
});
test("Theme Color edits sync with the web appearance", async () => {
  const f = fixture(local); f.update({ accentColor: "pink" }); await settle();
  expect(f.upsert).toHaveBeenCalledTimes(1);
  expect(f.upsert.mock.calls[0][0].webAppearance?.accentColor).toBe("pink");
});
test("first migration discovers remote appearance without overwriting it", async () => {
  const f = fixture(); f.setAuthoritative(record(remote)); await settle();
  expect(f.upsert).not.toHaveBeenCalled();
  expect(f.cache.getQueryData<RepoRecord<PreferencesRecord>>(Account.accountPreferencesQueryKey(viewer))?.value.webAppearance).toEqual(remote);
});
test("local edits preserve Apple appearance and unrelated account fields", async () => {
  const f = fixture(local); f.update({ theme: "dark" }); await settle();
  expect(f.upsert).toHaveBeenCalledTimes(1);
  const saved = f.cache.getQueryData<RepoRecord<PreferencesRecord>>(Account.accountPreferencesQueryKey(viewer))!.value;
  expect(saved.webAppearance?.theme).toBe("dark"); expect(saved.appleAppearance).toEqual(record().value.appleAppearance); expect(saved.showSocial).toBe(false);
});
test("a stale preference read cannot publish an older local appearance after a newer choice", async () => {
  const f = fixture(local), delayed = deferred<RepoRecord<PreferencesRecord>>(); f.get.mockImplementationOnce(() => delayed.promise);
  f.update({ theme: "dark" }); await settle();
  f.update({ theme: "light" }); await settle();
  expect(f.upsert).not.toHaveBeenCalled();
  await act(async () => { delayed.resolve(record(local)); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(f.upsert).toHaveBeenCalledTimes(1); expect(f.upsert.mock.calls[0][0].webAppearance?.theme).toBe("light");
});
test("switching accounts cancels a delayed old-account preference write", async () => {
  const f = fixture(local), delayed = deferred<RepoRecord<PreferencesRecord>>(); f.get.mockImplementationOnce(() => delayed.promise);
  f.update({ theme: "dark" }); await settle(); f.switchAccount();
  await act(async () => { delayed.resolve(record(local)); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(f.upsert).not.toHaveBeenCalled();
});

test("Walking Companions toggle edits sync with web appearance", async () => {
  const f = fixture(local); f.update({ showCompanions: true }); await settle();
  expect(f.upsert).toHaveBeenCalledTimes(1);
  expect(f.upsert.mock.calls[0][0].webAppearance).toEqual({ ...local, showCompanions: true });
});

test("a new viewer without preferences starts with system fonts and indigo", () => {
  const f = fixture(remote);
  f.update(remote);
  f.switchAccount();
  expect(f.setters.setFontFamily).toHaveBeenLastCalledWith("system");
  expect(f.setters.setAccentColor).toHaveBeenLastCalledWith("indigo");
  expect(f.upsert).not.toHaveBeenCalled();
});
