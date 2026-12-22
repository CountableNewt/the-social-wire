import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { interpretLabelValueDefinition } from "@atproto/api";
import * as Auth from "@/hooks/useAuth";
import * as Hook from "@/hooks/useSocialModerationSettings";
import * as Suggestions from "@/hooks/useLoginHandleSuggestions";
import { Toaster } from "@/components/shared/Toaster";
import { SocialModerationSettingsSection } from "@/components/Account/SocialModerationSettingsSection";

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const definition = interpretLabelValueDefinition({ identifier: "spoiler", severity: "inform", blurs: "none", locales: [{ lang: "en", name: "Spoiler", description: "Contains Spoilers" }], defaultSetting: "warn" }, did);
const mutate = mock((...args: unknown[]) => { void args; });
const lookup = mock(() => {});
let value: ReturnType<typeof Hook.useSocialModerationSettings>;
const restores: (() => void)[] = [];
beforeEach(() => {
  mutate.mockClear(); lookup.mockClear();
  const suggestions = spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>);
  restores.push(() => suggestions.mockRestore());
  value = { settings: { data: { moderation: { userDid: "did:plc:viewer", prefs: { adultContentEnabled: false, labels: {}, labelers: [{ did, labels: {} }], mutedWords: [], hiddenPosts: [] } }, labelers: [{ did, profile: { did, handle: "labels.example", displayName: "Helpful Labels" }, definitions: [definition], subscribed: true, mandatory: false }] }, isPending: false, isError: false, error: null }, lookup: { mutate: lookup, reset() {}, isPending: false, error: null }, change: { mutate, isPending: false, error: null } } as unknown as typeof value;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: "did:plc:viewer" } } as ReturnType<typeof Auth.useAuth>);
  const hook = spyOn(Hook, "useSocialModerationSettings").mockImplementation(() => value);
  restores.push(() => auth.mockRestore(), () => hook.mockRestore());
});
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

it("loads settings only when opened and maps informational actions to label preferences", () => {
  render(<SocialModerationSettingsSection />);
  expect(screen.queryByText("Helpful Labels")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByText("Contains Spoilers")).toBeTruthy();
  expect(within(screen.getByRole("group",{name:"Spoiler"})).getByRole("button", { name: "Show Badge" }).getAttribute("aria-pressed")).toBe("true");
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("group",{name:"Spoiler"})).getByRole("button", { name: "Off" }));
  expect(mutate.mock.calls.at(-1)?.[0]).toEqual({ type: "label", did, label: "spoiler", visibility: "ignore" });
  fireEvent.click(screen.getByRole("button", { name: "Show Badge" }));
  expect(mutate.mock.calls.at(-1)?.[0]).toEqual({ type: "label", did, label: "spoiler", visibility: "warn" });
});

for (const [blurs, severity] of [["media", "inform"], ["content", "none"], ["none", "alert"], ["none", "none"]] as const) {
  it(`offers appropriate actions for ${blurs} blur and ${severity} severity`, () => {
    value.settings.data!.labelers[0]!.definitions = [{ ...definition, blurs, severity }];
    render(<SocialModerationSettingsSection />);
    fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
    const buttons = (name: string) => within(screen.getByRole("group", { name })).getAllByRole("button");
    expect(buttons("Adult Content").map(button => button.textContent)).toEqual(["Show", "Warn", "Hide"]);
    const filterOnly = blurs === "none" && severity === "none";
    const actions = buttons("Spoiler");
    expect(actions.map(button => button.textContent)).toEqual(filterOnly ? ["Off", "Hide"] : ["Off", "Warn", "Hide"]);
    expect(actions.find(button => button.getAttribute("aria-pressed") === "true")?.textContent).toBe(filterOnly ? "Off" : "Warn");
    expect(mutate).not.toHaveBeenCalled();
  });
}

it("requires removal confirmation and validates lookup before offering subscription", () => {
  render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Labeler" }));
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("group", { name: "Confirm Labeler Removal" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove Labeler" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Removal" }));
  expect(mutate.mock.calls[0]?.[0]).toEqual({ type: "unsubscribe", did });
  fireEvent.change(screen.getByRole("combobox", { name: "Add Labeler" }), { target: { value: "new.example" } });
  fireEvent.click(screen.getByRole("button", { name: "Find Labeler" }));
  expect(lookup).toHaveBeenCalledWith("new.example");
  expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
});

it("disables adult labels and hides removal for required labelers", () => {
  const data = value.settings.data!;
  data.labelers[0]!.mandatory = true;
  data.labelers[0]!.definitions = [{ ...definition, flags: ["adult"] }];
  render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByText("Required")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove Labeler" })).toBeNull();
  const group = screen.getByRole("group", { name: "Spoiler" });
  expect(within(group).getAllByRole("button").every(button => button.hasAttribute("disabled"))).toBe(true);
  expect(within(group).getByRole("button", { name: "Hide" }).getAttribute("aria-pressed")).toBe("true");
});

it("withholds stale labeler controls when moderation reload fails", () => {
  value.settings.isError = true;
  value.settings.error = new Error("Moderation unavailable");
  render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByRole("alert").textContent).toBe("Moderation unavailable");
  expect(screen.queryByText("Helpful Labels")).toBeNull();
  expect(screen.queryByRole("button", { name: "Show" })).toBeNull();
});

it("uses shared actor suggestions before checking labeler eligibility", () => {
  spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [{ did: "did:plc:new", handle: "new.example", displayName: "New Labeler" }], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>);
  render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  fireEvent.focus(screen.getByRole("combobox", { name: "Add Labeler" }));
  fireEvent.click(screen.getByRole("option", { name: /New Labeler/ }));
  expect(lookup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Find Labeler" }));
  expect(lookup).toHaveBeenCalledWith("new.example");
  expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
});

it("keeps unavailable labelers removable without exposing names under incomplete moderation", () => {
  const data = value.settings.data!;
  data.labelers.push({ did: "did:plc:offline", profile: { did: "did:plc:offline", handle: "offline.example" }, definitions: [], mandatory: false, subscribed: true, unavailable: true });
  render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByText("did:plc:offline")).toBeTruthy();
  expect(screen.queryByText("Helpful Labels")).toBeNull();
  expect(screen.getByRole("button", { name: "Retry Unavailable Labelers" })).toBeTruthy();
  const row = screen.getByText("did:plc:offline").closest("div.rounded-xl")! as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "Remove Labeler" }));
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Removal" }));
  expect(mutate.mock.calls[0]?.[0]).toEqual({ type: "unsubscribe", did: "did:plc:offline" });
});

it("opens the labeler controls directly from the recovery link fragment", () => {
  window.history.replaceState(null, "", "/me/settings#social-moderation");
  try {
    render(<SocialModerationSettingsSection />);
    expect(screen.getByRole("button", { name: "Close Moderation Settings" })).toBeTruthy();
    expect(screen.getByText("Helpful Labels")).toBeTruthy();
  } finally {
    window.history.replaceState(null, "", "/");
  }
});

it("bounds long lists, searches all pages, and preserves the filter across moderation resets", () => {
  const labeler = value.settings.data!.labelers[0]!;
  labeler.definitions = Array.from({ length: 31 }, (_, index) => ({
    ...definition, identifier: `flag-${index}`, locales: [{ lang: "en", name: `Badge ${index}`, description: index === 30 ? "Rare Fruit" : "Other" }],
  }));
  const view = render(<SocialModerationSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByRole("link", { name: "Helpful Labels" }).getAttribute("href")).toContain(encodeURIComponent(did));
  expect(screen.getAllByRole("button", { name: "Show Badge" })).toHaveLength(10);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("11–20 of 31 Labels")).toBeTruthy();
  fireEvent.click(screen.getByText("Collapse Labels"));
  expect(screen.queryByText("Badge 10")).toBeNull();
  fireEvent.click(screen.getByText("Show 31 Labels"));
  const search = (query: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
  search("flag-27");
  expect(screen.getByText("Badge 27")).toBeTruthy();
  search("nothing");
  expect(screen.getByText("No Matching Labels")).toBeTruthy();
  search("FRUIT");
  fireEvent.click(screen.getByRole("button", { name: "Off" }));
  expect(mutate.mock.calls.at(-1)?.[0]).toEqual({ type: "label", did, label: "flag-30", visibility: "ignore" });
  value.settings.isError = true;
  view.rerender(<SocialModerationSettingsSection />);
  value.settings.isError = false;
  view.rerender(<SocialModerationSettingsSection />);
  expect(screen.getByText("Badge 30")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Show Badge" })).toHaveLength(1);
});

it("reports a failed change in a toast while lookup errors stay with the form", async () => {
  value.lookup = { ...value.lookup, error: new Error("Labeler not found") } as unknown as typeof value.lookup;
  render(<><Toaster /><SocialModerationSettingsSection /></>);
  fireEvent.click(screen.getByRole("button", { name: "Manage Labelers" }));
  expect(screen.getByRole("alert").closest("form")).toBe(screen.getByRole("combobox", { name: "Add Labeler" }).closest("form"));
  fireEvent.click(within(screen.getByRole("group", { name: "Spoiler" })).getByRole("button", { name: "Off" }));
  const options = mutate.mock.calls.at(-1)?.[1] as { onError: (error: Error) => void };
  act(() => options.onError(new Error("Save failed")));
  await waitFor(() => expect(screen.getAllByRole("alert").some((alert) =>
    alert.textContent?.includes("Could Not Update Moderation Settings") && alert.textContent.includes("Save failed"))).toBe(true));
});
