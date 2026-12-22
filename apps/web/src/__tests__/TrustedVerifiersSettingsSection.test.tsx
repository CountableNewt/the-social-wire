import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Auth from "@/hooks/useAuth";
import * as Verification from "@/lib/socialVerification";
import * as Suggestions from "@/hooks/useLoginHandleSuggestions";
import * as CachedImage from "@/hooks/useCachedImageUrl";
import { SocialVerificationProvider } from "@/contexts/SocialVerificationContext";
import { Toaster } from "@/components/shared/Toaster";
import { TrustedVerifiersSettingsSection } from "@/components/Account/TrustedVerifiersSettingsSection";
import { ProfileDisplayName } from "@/components/shared/ProfileDisplayName";
const viewer = "did:plc:abcdefghijklmnopqrstuvwx", other = "did:plc:bcdefghijklmnopqrstuvwxy", issuer = "did:plc:cdefghijklmnopqrstuvwxyz";
let did: string, client: QueryClient;
const restores: (() => void)[] = [];
const subject = { did: other, handle: "person.test", displayName: "Person", verification: { verifiedStatus: "valid", trustedVerifierStatus: "none", verifications: [] } };
beforeEach(() => {
  window.localStorage.clear(); did = viewer;
  const pointer = Object.getOwnPropertyDescriptor(globalThis, "PointerEvent");
  Object.defineProperty(globalThis, "PointerEvent", { configurable: true, value: window.PointerEvent ?? window.MouseEvent });
  restores.push(() => { if (pointer) Object.defineProperty(globalThis, "PointerEvent", pointer); else Reflect.deleteProperty(globalThis, "PointerEvent"); });
  for (const [name, value] of Object.entries({ requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (original) Object.defineProperty(globalThis, name, original); else Reflect.deleteProperty(globalThis, name); });
  }
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const suggestions = spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>); restores.push(() => suggestions.mockRestore());
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did } } as ReturnType<typeof Auth.useAuth>)); restores.push(() => auth.mockRestore());
  const profile = spyOn(Verification, "resolveVerifierProfile").mockResolvedValue({ did: issuer, handle: "verifier.test" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>); restores.push(() => profile.mockRestore());
  const records = spyOn(Verification, "loadCustomVerifications").mockResolvedValue([{ issuer, subject: other, handle: "person.test", displayName: "Person", uri: `at://${issuer}/app.bsky.graph.verification/one` }]); restores.push(() => records.mockRestore());
});
afterEach(() => { cleanup(); client.clear(); restores.splice(0).reverse().forEach(restore => restore()); window.localStorage.clear(); });
function App() { return <QueryClientProvider client={client}><SocialVerificationProvider><TrustedVerifiersSettingsSection /><ProfileDisplayName name="Person" subject={subject} /></SocialVerificationProvider></QueryClientProvider>; }
it.each(["keyboard", "pointer"])("selects a verifier suggestion with %s before explicitly adding it", async method => {
  const suggestions = spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({
    data: [{ did: issuer, handle: "verifier.test", displayName: "Example Verifier" }], isFetching: false,
  } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>); restores.push(() => suggestions.mockRestore());
  render(<App />);
  const input = screen.getByRole("combobox", { name: "Verifier Handle or DID" });
  fireEvent.change(input, { target: { value: "ver" } });
  fireEvent.focus(input);
  if (method === "keyboard") {
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
  } else {
    fireEvent.click(screen.getByRole("option", { name: /Example Verifier/ }));
  }
  expect((input as HTMLInputElement).value).toBe("verifier.test");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(Verification.resolveVerifierProfile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add Verifier" }));
  await waitFor(() => expect(Verification.resolveVerifierProfile).toHaveBeenCalledWith("verifier.test"));
  expect(await screen.findByRole("button", { name: "Remove Verifier: @verifier.test" })).toBeTruthy();
  expect((input as HTMLInputElement).value).toBe("");
});
it("accepts a manual DID when no suggestions are available", async () => {
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Verifier Handle or DID" }), { target: { value: issuer } });
  fireEvent.click(screen.getByRole("button", { name: "Add Verifier" }));
  await waitFor(() => expect(Verification.resolveVerifierProfile).toHaveBeenCalledWith(issuer));
  expect(await screen.findByRole("button", { name: "Remove Verifier: @verifier.test" })).toBeTruthy();
});
it("toggles official badges and adds/removes a custom verifier with immediate badge updates", async () => {
  render(<App />);
  expect(screen.getByRole("img", { name: "Verified on Bluesky" })).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Bluesky Verification" }));
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.change(screen.getByLabelText("Verifier Handle or DID"), { target: { value: "@verifier.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Verifier" }));
  expect(await screen.findByRole("img", { name: "Verified by a Custom Trusted Verifier" })).toBeTruthy();
  expect(JSON.parse(window.localStorage.getItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer)!)).toMatchObject({ includesBlueskyVerification: false, trustedVerifierDIDs: [issuer] });
  fireEvent.click(screen.getByRole("button", { name: "Remove Verifier: @verifier.test" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove Verifier" }));
  await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
  expect(screen.getByText("No Custom Verifiers.")).toBeTruthy();
});
it("isolates settings by account and rejects a late lookup after account handoff", async () => {
  let finish!: (value: Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>) => void;
  const profile = spyOn(Verification, "resolveVerifierProfile").mockImplementation(() => new Promise(resolve => { finish = resolve; })); restores.push(() => profile.mockRestore());
  const view = render(<App />);
  fireEvent.click(screen.getByRole("switch", { name: "Bluesky Verification" }));
  fireEvent.change(screen.getByLabelText("Verifier Handle or DID"), { target: { value: "verifier.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Verifier" }));
  did = other; view.rerender(<App />);
  expect(screen.getByRole("img", { name: "Verified on Bluesky" })).toBeTruthy();
  finish({ did: issuer, handle: "verifier.test" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Account Changed"));
  expect(window.localStorage.getItem(Verification.VERIFICATION_STORAGE_PREFIX + other)).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer)!).trustedVerifierDIDs).toEqual([]);
});
it("keeps concurrent preference changes when the verifier lookup finishes", async () => {
  let finish!: (value: Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>) => void;
  const profile = spyOn(Verification, "resolveVerifierProfile").mockImplementation(() => new Promise(resolve => { finish = resolve; })); restores.push(() => profile.mockRestore());
  render(<App />);
  fireEvent.change(screen.getByLabelText("Verifier Handle or DID"), { target: { value: "verifier.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Verifier" }));
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: false, trustedVerifierDIDs: [] }));
  finish({ did: issuer, handle: "verifier.test" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>);
  expect(await screen.findByRole("img", { name: "Verified by a Custom Trusted Verifier" })).toBeTruthy();
  expect(JSON.parse(window.localStorage.getItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer)!).includesBlueskyVerification).toBe(false);
});

it("hydrates saved verifier identities with avatar, display name and handle on mount", async () => {
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [issuer] }));
  const profile = spyOn(Verification, "resolveVerifierProfile").mockResolvedValue({ did: issuer, handle: "verifier.test", displayName: "Example Verifier", avatar: "https://images.example/verifier.png" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>); restores.push(() => profile.mockRestore());
  const images = spyOn(CachedImage, "useCachedImageUrl").mockImplementation(src => ({ objectUrl: src ?? undefined, failed: false })); restores.push(() => images.mockRestore());
  render(<App />);
  expect(await screen.findByText("Example Verifier")).toBeTruthy();
  expect(screen.getByText("@verifier.test")).toBeTruthy();
  expect(screen.getByRole("img", { name: "Example Verifier" }).getAttribute("src")).toBe("https://images.example/verifier.png");
  expect(within(screen.getByRole("list")).queryByText(issuer)).toBeNull();
  expect(profile).toHaveBeenCalledWith(issuer, expect.any(AbortSignal));
  expect(screen.getByRole("button", { name: "Remove Verifier: @verifier.test" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove Verifier: @verifier.test" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(JSON.parse(window.localStorage.getItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer)!).trustedVerifierDIDs).toEqual([issuer]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("Example Verifier")).toBeTruthy();
});

it("retains a removable DID fallback when saved profile metadata cannot be loaded", async () => {
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [issuer] }));
  const profile = spyOn(Verification, "resolveVerifierProfile").mockRejectedValue(new Error("Unavailable")); restores.push(() => profile.mockRestore());
  render(<App />);
  await waitFor(() => expect(client.getQueryState(["verificationIssuerProfile", issuer])?.status).toBe("error"));
  expect(within(screen.getByRole("list")).getByText(issuer)).toBeTruthy();
  expect(screen.getByRole("button", { name: `Remove Verifier: ${issuer}` })).toBeTruthy();
});

it("never labels a saved DID with another account's returned profile", async () => {
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [issuer] }));
  const profile = spyOn(Verification, "resolveVerifierProfile").mockResolvedValue({ did: other, handle: "wrong.test", displayName: "Wrong Identity" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>); restores.push(() => profile.mockRestore());
  render(<App />);
  await waitFor(() => expect(client.getQueryState(["verificationIssuerProfile", issuer])?.status).toBe("error"));
  expect(screen.queryByText("Wrong Identity")).toBeNull();
  expect(screen.queryByText("@wrong.test")).toBeNull();
  expect(screen.getByRole("button", { name: `Remove Verifier: ${issuer}` })).toBeTruthy();
});

it("uses the handle for a saved verifier without a display name or avatar", async () => {
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [issuer] }));
  render(<App />);
  expect(await screen.findByText("verifier.test")).toBeTruthy();
  expect(screen.getByText("@verifier.test")).toBeTruthy();
  expect(within(screen.getByRole("list")).queryByRole("img")).toBeNull();
});

it("ignores late saved-profile responses after switching accounts", async () => {
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + viewer, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [issuer] }));
  window.localStorage.setItem(Verification.VERIFICATION_STORAGE_PREFIX + other, JSON.stringify({ includesBlueskyVerification: true, trustedVerifierDIDs: [viewer] }));
  let finish!: (value: Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>) => void;
  const profile = spyOn(Verification, "resolveVerifierProfile").mockImplementation(async actor => actor === issuer ? new Promise(resolve => { finish = resolve; }) : { did: viewer, handle: "next.test", displayName: "Next Verifier" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>); restores.push(() => profile.mockRestore());
  const view = render(<App />);
  await waitFor(() => expect(finish).toBeDefined());
  did = other; view.rerender(<App />);
  expect(await screen.findByText("Next Verifier")).toBeTruthy();
  await act(async () => { finish({ did: issuer, handle: "old.test", displayName: "Old Verifier" } as Awaited<ReturnType<typeof Verification.resolveVerifierProfile>>); });
  expect(screen.queryByText("Old Verifier")).toBeNull();
  expect(screen.getByRole("button", { name: "Remove Verifier: @next.test" })).toBeTruthy();
  expect(profile.mock.calls.find(([actor]) => actor === issuer)?.[1]?.aborted).toBe(true);
});

it("sets and resets the badge color for an account verified by a trusted issuer", async () => {
  const key = Verification.VERIFICATION_STORAGE_PREFIX + viewer;
  window.localStorage.setItem(key, JSON.stringify({ trustedVerifierDIDs: [issuer], includesBlueskyVerification: false }));
  render(<App />);
  const badge = await screen.findByRole("img", { name: "Verified by a Custom Trusted Verifier" });
  fireEvent.change(screen.getByLabelText(/^Badge Color: (?!Bluesky)/), { target: { value: "#123456" } });
  expect(badge.style.color).toBe("rgb(18, 52, 86)");
  expect(Verification.parseVerificationPreferences(window.localStorage.getItem(key)).verifierColors?.[issuer]).toBe("#123456");
  fireEvent.click(screen.getByRole("button", { name: /^Reset Badge Color:/ }));
  expect(badge.style.color).toBe("");
});

it("persists a Bluesky theme swatch and lets the wheel override and reset it", () => {
  const view = render(<App />);
  const mint = "Mint Badge Color: Bluesky";
  fireEvent.click(screen.getByRole("button", { name: mint }));
  view.unmount();
  render(<App />);
  expect(screen.getByRole("button", { name: mint }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(screen.getByLabelText("Badge Color: Bluesky"), { target: { value: "#123456" } });
  const badge = screen.getByRole("img", { name: "Verified on Bluesky" });
  expect(badge.querySelector("svg")?.style.color).toBe("rgb(18, 52, 86)");
  fireEvent.click(screen.getByRole("button", { name: "Reset Badge Color: Bluesky" }));
  expect(badge.style.color).toBe("");
});

it("remembers Jerry’s badge setting by DID without hiding another account using his handle", () => {
  const jerry = { ...subject, did: "did:plc:vc7f4oafdgxsihk4cry2xpze", handle: "renamed.test" };
  const tree = <QueryClientProvider client={client}><SocialVerificationProvider>
    <TrustedVerifiersSettingsSection />
    <ProfileDisplayName name="Jerry" subject={jerry} />
    <ProfileDisplayName name="Other" subject={{ ...subject, handle: "jcsalterego.bsky.social" }} />
  </SocialVerificationProvider></QueryClientProvider>;
  const first = render(tree);
  const toggle = () => fireEvent.click(screen.getByRole("switch", { name: "Verify Jerry" }));
  const badges = () => screen.getAllByRole("img", { name: "Verified on Bluesky" });
  expect(badges()).toHaveLength(2);
  toggle();
  expect(badges()).toHaveLength(1);
  expect(badges()[0].parentElement?.textContent).toContain("Other");
  first.unmount();
  render(tree);
  expect(badges()).toHaveLength(1);
  toggle();
  expect(badges()).toHaveLength(2);
});

it("keeps the selected badge swatch unobscured and clears selection on reset", () => {
  render(<App />);
  const blue = screen.getByLabelText("Blue Badge Color: Bluesky");
  fireEvent.click(blue);
  expect(blue.getAttribute("aria-pressed")).toBe("true");
  expect(blue.childElementCount).toBe(0);
  expect(blue.style.color).toBe(blue.style.backgroundColor);
  expect(blue.classList.contains("aria-pressed:ring-current")).toBe(true);
  fireEvent.click(screen.getByLabelText("Reset Badge Color: Bluesky"));
  expect(blue.getAttribute("aria-pressed")).toBe("false");
});

it("reports a preference that cannot be saved without adding a message to the page", async () => {
  const view = render(<><Toaster /><App /></>);
  const write = spyOn(window.Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage is full."); });
  restores.push(() => write.mockRestore());
  fireEvent.click(screen.getByRole("switch", { name: "Bluesky Verification" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Storage is full.");
  expect(view.container.contains(alert)).toBe(false);
});
