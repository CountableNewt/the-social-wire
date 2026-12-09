import { expect, it } from "bun:test";
import { interpretLabelValueDefinitions, type AppBskyLabelerDefs } from "@atproto/api";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import type { BlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { joinSocialCatalogs, splitSocialCatalogs } from "@/lib/socialCatalogPersist";
import { socialModerationScope } from "@/lib/socialQueryScope";

const did = "did:plc:viewer";
const labeler = "did:plc:labeler";
const catalogKey = ["blueskySocial", did, "catalog", "cache-v1"];
const timelineKey = ["blueskySocial", did, "timeline", "cache-v1", "following", "", []];

function catalog(): BlueskySocialCatalog {
  const view = {
    creator: { did: labeler, handle: "labeler.test" },
    policies: { labelValues: [], labelValueDefinitions: [
      { identifier: "city", severity: "inform", blurs: "none", locales: [{ lang: "en", name: "City", description: "Lives here." }] },
      { identifier: "gore", severity: "alert", blurs: "media", defaultSetting: "hide", adultOnly: true, locales: [] },
      { identifier: "spoiler", severity: "none", blurs: "content", defaultSetting: "ignore", locales: [{ lang: "fr", name: "Divulgâcheur", description: "" }] },
    ] },
  } as unknown as AppBskyLabelerDefs.LabelerViewDetailed;
  return {
    feeds: [{ kind: "following", name: "Following" }] as BlueskySocialCatalog["feeds"],
    moderation: {
      userDid: did,
      prefs: { adultContentEnabled: false, labels: {}, labelers: [{ did: labeler, labels: {} }], mutedWords: [], hiddenPosts: [] },
      labelDefs: { [labeler]: interpretLabelValueDefinitions(view) },
      labelerAvatars: {}, labelerProfiles: { [labeler]: { handle: "labeler.test" } },
    },
  };
}

function client(data: BlueskySocialCatalog): PersistedClient {
  const query = (queryKey: unknown[], value: unknown) => ({ queryKey, queryHash: JSON.stringify(queryKey), state: { data: value, dataUpdatedAt: 1, status: "success" } });
  return { timestamp: 1, buster: "", clientState: { mutations: [], queries: [
    query(timelineKey, { pages: [], pageParams: [] }),
    query(catalogKey, data),
  ] as unknown as PersistedClient["clientState"]["queries"] } };
}

it("moves catalogs out of the main snapshot and stores only published label fields", () => {
  const parts = splitSocialCatalogs(client(catalog()));
  expect(parts.client.clientState.queries.map(query => query.queryKey)).toEqual([timelineKey]);
  const [stored] = parts.value() as { state: { data: BlueskySocialCatalog } }[];
  const definitions = stored.state.data.moderation.labelDefs![labeler];
  for (const definition of definitions) {
    expect(Object.keys(definition)).not.toContain("behaviors");
    expect(Object.keys(definition)).not.toContain("definedBy");
    expect(Object.keys(definition)).not.toContain("flags");
  }
  expect(definitions.map(definition => definition.identifier)).toEqual(["city", "gore", "spoiler"]);
});

it("restores exactly the interpreted moderation that was saved", () => {
  const original = catalog();
  const parts = splitSocialCatalogs(client(original));
  const restored = joinSocialCatalogs(parts.client, structuredClone(parts.value()));
  const data = restored.clientState.queries.find(query => query.queryKey[2] === "catalog")!.state.data as BlueskySocialCatalog;
  expect(data).toEqual(original);
  expect(socialModerationScope(data.moderation)).toBe(socialModerationScope(original.moderation));
  expect(restored.clientState.queries.map(query => query.queryKey)).toEqual([timelineKey, catalogKey]);
});

it("keeps the version for equivalent catalogs and changes it with moderation or feeds", () => {
  const version = splitSocialCatalogs(client(catalog())).version;
  expect(splitSocialCatalogs(client(catalog())).version).toEqual(version);
  const relabeled = catalog();
  relabeled.moderation.labelDefs![labeler] = relabeled.moderation.labelDefs![labeler].slice(1);
  expect(splitSocialCatalogs(client(relabeled)).version).not.toEqual(version);
  const renamed = catalog();
  renamed.feeds = [{ kind: "following", name: "Home" }] as BlueskySocialCatalog["feeds"];
  expect(splitSocialCatalogs(client(renamed)).version).not.toEqual(version);
  expect(splitSocialCatalogs({ ...client(catalog()), clientState: { mutations: [], queries: [] } }).version).toEqual([]);
});

it("replaces catalogs left in a legacy snapshot with the separate record", () => {
  const legacy = client(catalog());
  const replacement = catalog();
  replacement.feeds = [];
  const restored = joinSocialCatalogs(legacy, splitSocialCatalogs(client(replacement)).value());
  const catalogs = restored.clientState.queries.filter(query => query.queryKey[2] === "catalog");
  expect(catalogs).toHaveLength(1);
  expect((catalogs[0].state.data as BlueskySocialCatalog).feeds).toEqual([]);
  expect(joinSocialCatalogs(legacy, undefined)).toBe(legacy);
});
