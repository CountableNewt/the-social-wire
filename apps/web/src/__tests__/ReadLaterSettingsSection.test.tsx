import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Auth from "@/hooks/useAuth";
import * as PDS from "@/hooks/usePDSClient";
import * as Preferences from "@/hooks/useReadLaterPreferences";
import * as Collections from "@/hooks/useSembleReadLater";
import * as Sync from "@/lib/syncPreferencesClient";
import { Toaster } from "@/components/shared/Toaster";
import { ReadLaterSettingsSection } from "@/components/Account/ReadLaterSettingsSection";
const restores: (() => void)[] = [];
beforeAll(() => {
  for (const name of ["HTMLElement", "Element", "Node"] as const)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: window[name],
    });
});
afterEach(() => {
  cleanup();
  restores
    .splice(0)
    .reverse()
    .forEach((restore) => restore());
});
function setup(service: "latr-link" | "semble", fail = false) {
  const collection = {
    uri: "at://did:plc:viewer/network.cosmik.collection/read",
    name: "Read",
    cardCount: 2,
  };
  const writes: unknown[] = [];
  const oauth = { did: "did:plc:viewer" };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({
    getOAuthSession: () => oauth,
  } as unknown as ReturnType<typeof Auth.useAuth>);
  const pds = spyOn(PDS, "usePDSClient").mockReturnValue({
    getPreferences: async () => null,
    upsertPreferences: async (value: unknown) => {
      writes.push(value);
      if (fail) throw new Error("Could not save preferences.");
      return { uri: "at://did:plc:viewer/app.thesocialwire.preferences/self", cid: "saved", value };
    },
  } as unknown as ReturnType<typeof PDS.usePDSClient>);
  const preferences = spyOn(
    Preferences,
    "useConfiguredReadLaterService",
  ).mockReturnValue({
    serviceId: service,
    sembleConnection:
      service === "semble"
        ? { collectionUri: collection.uri, collectionName: collection.name }
        : undefined,
  } as unknown as ReturnType<typeof Preferences.useConfiguredReadLaterService>);
  const collections = spyOn(
    Collections,
    "useSembleCollections",
  ).mockReturnValue({
    collections: [collection],
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof Collections.useSembleCollections>);
  const sync = spyOn(Sync, "fetchSyncPreferences").mockResolvedValue(null);
  restores.push(
    ...[auth, pds, preferences, collections, sync].map(
      (spy) => () => spy.mockRestore(),
    ),
  );
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <Toaster />
      <ReadLaterSettingsSection />
    </QueryClientProvider>,
  );
  return { writes, collection, cache };
}
describe("Read Later provider collection disclosure", () => {
  it("hides Semble choices for L@tr and reveals them without changing preferences", () => {
    const { writes } = setup("latr-link");
    expect(
      screen.queryByRole("combobox", { name: "Semble Collection" }),
    ).toBeNull();
    const latr = screen.getByRole("button", { name: "Use L@tr.link", pressed: true });
    const semble = screen.getByRole("button", { name: "Use Semble", pressed: false });
    expect(latr.className).toContain("border-[color:var(--purple-sidebar-selected-border)]");
    fireEvent.click(semble);
    expect(semble.className).toContain("border-[color:var(--purple-sidebar-selected-border)]");
    expect(latr.className).not.toContain("border-[color:var(--purple-sidebar-selected-border)]");
    expect(
      screen.getByRole("combobox", { name: "Semble Collection" }),
    ).toBeTruthy();
    expect(writes).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Use L@tr.link" }));
    expect(
      screen.queryByRole("combobox", { name: "Semble Collection" }),
    ).toBeNull();
    expect(writes).toHaveLength(0);
  });
  it("commits Semble only after an explicit valid collection selection", async () => {
    const { writes, collection, cache } = setup("latr-link");
    fireEvent.click(screen.getByRole("button", { name: "Use Semble" }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Semble Collection" }),
      { target: { value: collection.uri } },
    );
    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { readLaterService: string }).readLaterService).toBe(
      "semble",
    );
    await waitFor(() => expect(cache.getQueryData(Preferences.accountPreferencesQueryKey("did:plc:viewer"))).toBeDefined());
    expect(cache.getQueryData(Preferences.ACCOUNT_PREFERENCES_QUERY_KEY)).toBeUndefined();
  });
  it("keeps the configured Semble picker visible and restores it if switching fails", async () => {
    const { writes } = setup("semble", true);
    expect(
      screen.getByRole("combobox", { name: "Semble Collection" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use L@tr.link" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Could not save preferences",
      ),
    );
    expect(
      screen.getByRole("combobox", { name: "Semble Collection" }),
    ).toBeTruthy();
  });
});
