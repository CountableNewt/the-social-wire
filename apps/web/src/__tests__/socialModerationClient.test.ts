import { describe, expect, it } from "bun:test";
import { interpretLabelValueDefinition, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { changeSocialLabeler, getSocialLabeler, getSocialModerationSettings, localizedSocialLabel, socialLabelVisibility } from "@/lib/socialModerationClient";

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const mandatoryDid = "did:plc:ar7c4by46qjdydhdevvrndac";
const definition = interpretLabelValueDefinition({ identifier: "spoiler", severity: "inform", blurs: "none", defaultSetting: "warn", locales: [{ lang: "en", name: "Spoiler", description: "Contains Spoilers" }, { lang: "fr", name: "Divulgation", description: "Une Divulgation" }] }, did);
function fixture({ adult = false, service = true } = {}) {
  let preferences: unknown[] = [{ $type: "app.bsky.actor.defs#labelersPref", labelers: [{ did }] }, { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [{ id: "saved", type: "timeline", value: "following", pinned: true }] }, { $type: "app.bsky.actor.defs#adultContentPref", enabled: adult }];
  const writes: unknown[][] = [];
  const session = { did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", fetchHandler: async (path: string, init?: RequestInit) => {
    const method = new URL(path, "https://pds.example").pathname.split("/").at(-1);
    if (method === "app.bsky.actor.getProfile") return Response.json({ did, handle: "labels.example" });
    if (method === "app.bsky.labeler.getServices") return Response.json({ views: service ? [{ $type: "app.bsky.labeler.defs#labelerViewDetailed", uri: `at://${did}/app.bsky.labeler.service/self`, cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku", creator: { did, handle: "labels.example" }, policies: { labelValues: ["spoiler"], labelValueDefinitions: [{ identifier: "spoiler", severity: "inform", blurs: "none", adultOnly: false, defaultSetting: "warn", locales: definition.locales }] }, indexedAt: "2026-10-10T00:00:00Z" }] : [] });
    if (method === "app.bsky.actor.getPreferences") return Response.json({ preferences });
    if (method === "app.bsky.actor.putPreferences") { const body = await new Response(init?.body).json(); preferences = body.preferences; writes.push(body.preferences); return Response.json({}); }
    throw new Error(`Unexpected ${method}`);
  } } as unknown as OAuthSession;
  return { session, writes, preferences: () => preferences };
}

function settingsFixture({ custom = "available", controller }: { custom?: "available" | "missing" | "failed"; controller?: AbortController } = {}) {
  let preferences = [
    { $type: "app.bsky.actor.defs#labelersPref", labelers: [{ did }] },
    { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [{ id: "saved", type: "timeline", value: "following", pinned: true }] },
    { $type: "app.bsky.actor.defs#adultContentPref", enabled: true },
    { $type: "app.bsky.actor.defs#contentLabelPref", label: "spoiler", labelerDid: did, visibility: "hide" },
  ];
  const writes: unknown[][] = [];
  const methods: string[] = [];
  const session = { did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", fetchHandler: async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://pds.example");
    const method = url.pathname.split("/").at(-1)!;
    methods.push(method);
    if (method === "app.bsky.actor.getPreferences") return Response.json({ preferences });
    if (method === "app.bsky.actor.putPreferences") {
      const body = await new Response(init?.body).json();
      preferences = body.preferences;
      writes.push(body.preferences);
      return Response.json({});
    }
    if (method === "app.bsky.labeler.getServices") {
      expect(new Headers(init?.headers).get("atproto-proxy")).toBe("did:web:api.bsky.app#bsky_appview");
      expect(url.searchParams.get("detailed")).toBe("true");
      const requested = url.searchParams.getAll("dids");
      if (requested.includes(did)) {
        controller?.abort(new Error("Settings request aborted"));
        if (custom === "failed") throw new Error("Labeler service is offline");
      }
      return Response.json({ views: requested.filter(value => value === mandatoryDid || (value === did && custom === "available")).map(value => ({
        $type: "app.bsky.labeler.defs#labelerViewDetailed", uri: `at://${value}/app.bsky.labeler.service/self`,
        cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku", creator: { did: value, handle: value === mandatoryDid ? "moderation.example" : "labels.example" },
        policies: { labelValues: ["spoiler"], labelValueDefinitions: [{ identifier: "spoiler", severity: "inform", blurs: "none", defaultSetting: "warn", locales: definition.locales }] },
        indexedAt: "2026-10-10T00:00:00Z",
      })) });
    }
    throw new Error(`Unexpected ${method}`);
  } } as unknown as OAuthSession;
  return { session, writes, methods, preferences: () => preferences };
}

describe("Social labeler preferences", () => {
  it("keeps an omitted subscribed service removable alongside available required definitions", async () => {
    const context = settingsFixture({ custom: "missing" });
    const settings = await getSocialModerationSettings(context.session);
    expect(settings.labelers).toHaveLength(2);
    expect(settings.labelers.find(labeler => labeler.did === did)).toMatchObject({ did, profile: { did, handle: did }, definitions: [], unavailable: true, mandatory: false, subscribed: true });
    expect(settings.labelers.find(labeler => labeler.did === mandatoryDid)).toMatchObject({ unavailable: false, mandatory: true });
    expect(settings.moderation.labelDefs?.[mandatoryDid]?.[0]?.identifier).toBe("spoiler");
    expect(settings.moderation.labelDefs?.[did]).toBeUndefined();
    expect(settings.moderation.prefs.labelers.some(labeler => labeler.did === did)).toBe(true);
    expect(context.writes).toHaveLength(0);
    expect(context.methods).not.toContain("app.bsky.actor.getProfile");
  });

  it("isolates an offline service instead of hiding all moderation controls", async () => {
    const context = settingsFixture({ custom: "failed" });
    const settings = await getSocialModerationSettings(context.session);
    expect(settings.labelers.find(labeler => labeler.did === did)?.unavailable).toBe(true);
    expect(settings.labelers.find(labeler => labeler.did === mandatoryDid)?.definitions[0]?.identifier).toBe("spoiler");
    expect(context.writes).toHaveLength(0);
  });

  it("restores definitions after an unavailable labeler recovers without changing subscriptions", async () => {
    const context = settingsFixture({ custom: "available" });
    const original = context.session.fetchHandler.bind(context.session);
    let offline = true;
    context.session.fetchHandler = async (path, init) => {
      const url = new URL(String(path), "https://pds.example");
      if (offline && url.pathname.endsWith("app.bsky.labeler.getServices") && url.searchParams.getAll("dids").includes(did)) return Response.json({ views: [] });
      return original(path, init);
    };
    expect((await getSocialModerationSettings(context.session)).labelers.find(labeler => labeler.did === did)?.unavailable).toBe(true);
    offline = false;
    const settings = await getSocialModerationSettings(context.session);
    expect(settings.labelers.find(labeler => labeler.did === did)?.unavailable).toBe(false);
    expect(settings.moderation.labelDefs?.[did]?.[0]?.identifier).toBe("spoiler");
    expect(settings.moderation.prefs.labelers.some(labeler => labeler.did === did)).toBe(true);
    expect(context.writes).toHaveLength(0);
  });

  it("does not mistake cancellation for an unavailable labeler", async () => {
    const controller = new AbortController();
    const context = settingsFixture({ custom: "failed", controller });
    await expect(getSocialModerationSettings(context.session, controller.signal)).rejects.toThrow("Settings request aborted");
    expect(context.writes).toHaveLength(0);
  });

  for (const failure of ["Allow the permissions for this feature, then retry this action.", "insufficient_scope"]) {
    it(`does not misreport an OAuth permission failure as an unavailable service: ${failure}`, async () => {
      const context = settingsFixture({ custom: "missing" });
      const original = context.session.fetchHandler.bind(context.session);
      context.session.fetchHandler = async (path, init) => {
        if (String(path).includes("app.bsky.labeler.getServices")) throw new Error(failure);
        return original(path, init);
      };
      await expect(getSocialModerationSettings(context.session)).rejects.toThrow(failure);
      expect(context.writes).toHaveLength(0);
    });
  }

  it("preserves permission recovery wrapped by the OAuth transport", async () => {
    const context = settingsFixture({ custom: "missing" });
    const original = context.session.fetchHandler.bind(context.session);
    context.session.fetchHandler = async (path, init) => {
      if (String(path).includes("app.bsky.labeler.getServices")) throw new Error("Transport failure", { cause: new Error("Allow the permissions for this feature, then retry this action.") });
      return original(path, init);
    };
    await expect(getSocialModerationSettings(context.session)).rejects.toThrow("Transport failure");
    expect(context.writes).toHaveLength(0);
  });

  it("removes an unavailable subscription directly while preserving unrelated preferences", async () => {
    const context = settingsFixture({ custom: "missing" });
    const before = context.preferences().filter(preference => preference.$type !== "app.bsky.actor.defs#labelersPref");
    await getSocialModerationSettings(context.session);
    context.methods.length = 0;
    await changeSocialLabeler(context.session, { type: "unsubscribe", did });
    expect(context.methods).toEqual(["app.bsky.actor.getPreferences", "app.bsky.actor.putPreferences"]);
    expect(context.writes).toHaveLength(1);
    expect(context.preferences()).toContainEqual({ $type: "app.bsky.actor.defs#labelersPref", labelers: [] });
    for (const preference of before) expect(context.preferences()).toContainEqual(preference);
    const refreshed = await getSocialModerationSettings(context.session);
    expect(refreshed.labelers.map(labeler => labeler.did)).toEqual([mandatoryDid]);
  });

  it("validates labeler services and localizes definitions", async () => {
    const { session } = fixture();
    const labeler = await getSocialLabeler(session, "@labels.example");
    expect(labeler.did).toBe(did);
    expect(labeler.definitions[0]?.identifier).toBe("spoiler");
    expect(localizedSocialLabel(definition, ["fr-CA"])).toEqual({ name: "Divulgation", description: "Une Divulgation" });
    expect(localizedSocialLabel(definition, ["de"])).toEqual({ name: "Spoiler", description: "Contains Spoilers" });
    await expect(getSocialLabeler(fixture({ service: false }).session, did)).rejects.toThrow("does not publish");
    await expect(getSocialLabeler(session, "https://labels.example")).rejects.toThrow("handle or DID");
  });

  it("writes per-label visibility without replacing unrelated preferences", async () => {
    const context = fixture();
    await changeSocialLabeler(context.session, { type: "label", did, label: "spoiler", visibility: "ignore" });
    expect(context.writes).toHaveLength(1);
    expect(context.preferences()).toContainEqual({ $type: "app.bsky.actor.defs#contentLabelPref", labelerDid: did, label: "spoiler", visibility: "ignore" });
    expect(context.preferences()).toContainEqual({ $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [{ id: "saved", type: "timeline", value: "following", pinned: true }] });
    await changeSocialLabeler(context.session, { type: "unsubscribe", did });
    expect(context.preferences()).toContainEqual({ $type: "app.bsky.actor.defs#labelersPref", labelers: [] });
    await changeSocialLabeler(context.session, { type: "subscribe", did });
    expect(context.preferences()).toContainEqual({ $type: "app.bsky.actor.defs#labelersPref", labelers: [{ did }] });
  });

  it("rejects mandatory labeler removal and unknown labels without writes", async () => {
    const context = fixture();
    await expect(changeSocialLabeler(context.session, { type: "unsubscribe", did: "did:plc:ar7c4by46qjdydhdevvrndac" })).rejects.toThrow("required");
    await expect(changeSocialLabeler(context.session, { type: "label", did, label: "missing", visibility: "hide" })).rejects.toThrow("no longer available");
    expect(context.writes).toHaveLength(0);
  });

  it("honors labeler overrides and disables adult or nonconfigurable labels", () => {
    const moderation: ModerationOpts = { userDid: "did:plc:viewer", prefs: { adultContentEnabled: false, labels: {}, labelers: [{ did, labels: { spoiler: "ignore" } }], mutedWords: [], hiddenPosts: [] } };
    expect(socialLabelVisibility(definition, moderation)).toEqual({ visibility: "ignore", disabled: false });
    expect(socialLabelVisibility({ ...definition, flags: ["adult"] }, moderation)).toEqual({ visibility: "hide", disabled: true });
    expect(socialLabelVisibility({ ...definition, configurable: false }, moderation)).toEqual({ visibility: "warn", disabled: true });
  });
});

it("updates global adult content while preserving feeds, labelers and custom label choices", async () => {
  const context = settingsFixture();
  const before = structuredClone(context.preferences());
  await changeSocialLabeler(context.session, { type: "adult", enabled: false });
  expect(context.preferences().find(item => item.$type === "app.bsky.actor.defs#adultContentPref")).toMatchObject({ enabled: false });
  expect(context.preferences().filter(item => item.$type !== "app.bsky.actor.defs#adultContentPref"))
    .toEqual(before.filter(item => item.$type !== "app.bsky.actor.defs#adultContentPref"));
  expect(context.methods).not.toContain("app.bsky.labeler.getServices");
});

it("updates a built-in label without overwriting adult settings or labeler-specific preferences", async () => {
  const context = settingsFixture();
  const before = structuredClone(context.preferences());
  await changeSocialLabeler(context.session, { type: "builtin", label: "porn", visibility: "warn" });
  const preferences = context.preferences() as { $type: string; label?: string; labelerDid?: string; visibility?: string }[];
  expect(preferences.find(item => item.$type === "app.bsky.actor.defs#contentLabelPref" && item.label === "porn")).toMatchObject({ visibility: "warn" });
  expect(preferences.filter(item => !(item.$type === "app.bsky.actor.defs#contentLabelPref" && (item.label === "porn" || item.label === "nsfw")))).toEqual(before);
  expect(preferences.find(item => item.label === "nsfw")).toMatchObject({ visibility: "warn" });
  expect(preferences.find(item => item.label === "spoiler")).toMatchObject({ labelerDid: did, visibility: "hide" });
  expect(context.methods).not.toContain("app.bsky.labeler.getServices");
});

it("refuses built-in adult overrides while adult content is disabled", async () => {
  const context = fixture({ adult: false });
  await expect(changeSocialLabeler(context.session, { type: "builtin", label: "porn", visibility: "ignore" })).rejects.toThrow("cannot be changed");
  expect(context.writes).toHaveLength(0);
});
