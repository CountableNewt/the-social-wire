import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { interpretLabelValueDefinition, type AppBskyActorDefs } from "@atproto/api";
import type { SocialModerationOpts } from "@/lib/socialModerationTypes";
import { socialProfileLabels } from "@/lib/socialPostLabels";
import { SocialProfileLabels } from "@/components/Social/SocialProfileLabels";

const browserGlobals = [
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
] as const;
const originalBrowserGlobals = browserGlobals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
beforeAll(() => {
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    value: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    configurable: true,
    value: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: window.getComputedStyle.bind(window),
  });
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const [name, descriptor] of originalBrowserGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

afterEach(() => {
  cleanup();
});

const labelerDid = "did:plc:profilelabeler0000000000";
const definitions = ["journalist", "verified-press", "community"].map((identifier, index) =>
  interpretLabelValueDefinition({
    identifier,
    severity: "inform",
    blurs: "none",
    defaultSetting: "ignore",
    locales: [
      { lang: "en", name: `Badge ${index + 1}`, description: `Profile badge description ${index + 1}` },
    ],
  }, labelerDid),
);

const moderation: SocialModerationOpts = {
  userDid: "did:plc:viewer0000000000000000",
  prefs: {
    adultContentEnabled: true,
    labels: {},
    labelers: [{ did: labelerDid, labels: {} }],
    mutedWords: [],
    hiddenPosts: [],
  },
  labelDefs: { [labelerDid]: definitions },
  labelerProfiles: { [labelerDid]: { displayName: "Press Labeler", handle: "press.labels.test" } },
  labelerAvatars: { [labelerDid]: "https://images.example/press-labeler.png" },
};

const actorDid = "did:plc:author0000000000000000";
const profile: AppBskyActorDefs.ProfileViewDetailed = {
  did: actorDid,
  handle: "reporter.test",
  displayName: "Reporter",
  labels: definitions.map(definition => ({
    src: labelerDid,
    uri: actorDid,
    val: definition.identifier,
    cts: "2026-10-10T00:00:00Z",
  })),
};

describe("SocialProfileLabels", () => {
  it("resolves active subscribed labels and filters negated, expired, unknown, and internal labels", () => {
    const resolved = socialProfileLabels({
      ...profile,
      labels: [
        { src: labelerDid, uri: actorDid, val: "journalist", cts: "2026-10-10T00:00:00Z" },
        { src: labelerDid, uri: actorDid, val: "community", cts: "2026-10-10T00:00:00Z" },
        { src: labelerDid, uri: actorDid, val: "community", neg: true, cts: "2026-10-10T01:00:00Z" },
        { src: labelerDid, uri: actorDid, val: "verified-press", cts: "2026-10-10T00:00:00Z", exp: "2026-10-09T00:00:00Z" },
        { src: "did:plc:unsubscribed0000000000", uri: actorDid, val: "journalist", cts: "2026-10-10T00:00:00Z" },
        { src: labelerDid, uri: actorDid, val: "!hide", cts: "2026-10-10T00:00:00Z" },
      ],
    }, moderation, Date.parse("2026-10-10T02:00:00Z"));
    expect(resolved.map(item => item.definition.identifier)).toEqual(["journalist"]);
  });

  it("renders up to two profile label pills, collapses overflow, and opens the full dialog", async () => {
    render(<SocialProfileLabels profile={profile} moderation={moderation} />);
    expect(screen.getByRole("button", { name: "Badge 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Badge 2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Badge 3" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+1 Label" }));
    const dialog = await screen.findByRole("dialog", { name: "Profile Labels" });
    expect(within(dialog).getAllByRole("heading", { level: 3 })).toHaveLength(3);
    expect(within(dialog).getAllByText("Press Labeler")).toHaveLength(3);
    expect(within(dialog).getAllByText("@press.labels.test")).toHaveLength(3);
    expect(within(dialog).getByRole("link", { name: "Manage Labelers" }).getAttribute("href")).toBe("/me/settings#social-moderation");
  });

  it("renders nothing when the profile has no visible labels", () => {
    const { container } = render(<SocialProfileLabels profile={{ ...profile, labels: [] }} moderation={moderation} />);
    expect(container.textContent).toBe("");
  });
});
