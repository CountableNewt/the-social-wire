/**
 * Unit tests for lib/pdsClient.ts
 *
 * Tests the record shaping logic and helpers.
 * PDSClient XRPC calls are not tested here (they require a running PDS);
 * those are integration tests.
 */

import { describe, it, expect } from "bun:test";
import {
  rkeyFromURI,
  COLLECTION_FOLDER,
  COLLECTION_PUB_PREFS,
  COLLECTION_PREFERENCES,
  COLLECTION_STANDARD_SITE_SUBSCRIPTION,
  COLLECTION_LATR_SAVED_EXTERNAL,
  COLLECTION_LATR_SAVED_ITEM,
  COLLECTION_SKYREADER_FEED_SUBSCRIPTION,
  mergeExternalsAndItemsToHttpsRows,
  mergeGatewayItemsWithExternalRecords,
  mergedLatrSavesFromGatewayItems,
  filterMergedLatrSavesByState,
  skyreaderFeedSubscriptionRecord,
  mergePreferencesRecord,
  type LatrSavedExternalRecord,
  type LatrSavedItemRecord,
  type PreferencesRecord,
  PSEUDO_FOLDER_MY_URI,
} from "@/lib/pdsClient";
import { STANDARD_SITE_RECOMMEND_COLLECTION } from "@/lib/standardSiteRecommendation";

describe("rkeyFromURI", () => {
  it("extracts rkey from an at-uri", () => {
    const uri = "at://did:plc:alice123/app.thesocialwire.folder/3lmn4op56qr7s";
    expect(rkeyFromURI(uri)).toBe("3lmn4op56qr7s");
  });

  it("returns the input if there is no slash", () => {
    expect(rkeyFromURI("justanrkey")).toBe("justanrkey");
  });

  it("handles at-uri for publicationPrefs", () => {
    const uri = `at://did:plc:bob/app.thesocialwire.publicationPrefs/abc123`;
    expect(rkeyFromURI(uri)).toBe("abc123");
  });
});

describe("mergePreferencesRecord", () => {
  it("preserves hidden tools across section toggles and unrelated preference updates", () => {
    const hidden = mergePreferencesRecord({ hiddenTools: ["livePost", "analytics"], showToolsSection: false }, null);
    const edited = mergePreferencesRecord({ showSocial: false }, hidden);
    expect(edited.showToolsSection).toBe(false);
    expect(mergePreferencesRecord({ showToolsSection: true }, edited).hiddenTools).toEqual(["livePost", "analytics"]);
    expect(mergePreferencesRecord({ hiddenTools: [] }, edited).hiddenTools).toEqual([]);
  });

  it("preserves independent Apple and Web appearance during unrelated preference edits", () => {
    const previous = mergePreferencesRecord({
      appleAppearance: { theme: "dark", font: "rounded", accentColor: "purple", boldText: true },
      webAppearance: { theme: "light", font: "mono", fontFamily: "geist", boldText: false },
    }, null);
    const changed = mergePreferencesRecord({ showSocial: false, articleLabelPreferences: { sexual: "hide" } }, previous);
    expect(changed.appleAppearance).toEqual(previous.appleAppearance);
    expect(changed.webAppearance).toEqual(previous.webAppearance);
    const webEdit = mergePreferencesRecord({ webAppearance: { ...previous.webAppearance!, theme: "system" } }, changed);
    expect(webEdit.appleAppearance).toEqual(previous.appleAppearance);
    expect(webEdit.articleLabelPreferences).toEqual({ sexual: "hide" });
  });

  it("preserves a disabled automatic read preference through unrelated writes and supports re-enabling", () => {
    const manual = mergePreferencesRecord({ automaticallyMarkAsRead: false }, null);
    const changed = mergePreferencesRecord({ rssArticleOpenMode: "reader" }, manual);
    expect(changed.automaticallyMarkAsRead).toBe(false);
    expect(mergePreferencesRecord({ automaticallyMarkAsRead: true }, changed).automaticallyMarkAsRead).toBe(true);
  });

  it("preserves disabled Social and Podcasts through unrelated writes and re-enables independently", () => {
    const hidden = mergePreferencesRecord({ showSocial: false, showPodcasts: false }, null);
    const updated = mergePreferencesRecord({ rssArticleOpenMode: "reader" }, hidden);
    expect(updated.showSocial).toBe(false);
    expect(updated.showPodcasts).toBe(false);
    const enabled = mergePreferencesRecord({ showSocial: true }, updated);
    expect(enabled.showSocial).toBe(true);
    expect(enabled.showPodcasts).toBe(false);
  });

  it("preserves crypto hiding through unrelated saves and supports explicit re-enabling", () => {
    const hidden = mergePreferencesRecord({ hideFinanceCrypto: true }, null);
    const changed = mergePreferencesRecord({ showSports: false }, hidden);
    expect(changed.hideFinanceCrypto).toBe(true);
    expect(mergePreferencesRecord({ hideFinanceCrypto: false }, changed).hideFinanceCrypto).toBe(false);
  });

  it("preserves hidden discovery feeds through unrelated saves and supports re-enabling", () => {
    const hidden = mergePreferencesRecord({ showWire: false, showCircle: false }, null);
    const updated = mergePreferencesRecord({ rssArticleOpenMode: "reader" }, hidden);
    expect(updated.showWire).toBe(false);
    expect(updated.showCircle).toBe(false);
    const enabled = mergePreferencesRecord({ showWire: true }, updated);
    expect(enabled.showWire).toBe(true);
    expect(enabled.showCircle).toBe(false);
  });

  it("preserves the Semble connection when unrelated feed preferences change", () => {
    const previous: PreferencesRecord = {
      $type: COLLECTION_PREFERENCES,
      readLaterService: "semble" as const,
      readLaterConnections: {
        semble: {
          collectionUri:
            "at://did:plc:viewer/network.cosmik.collection/readlater",
          collectionName: "Read Later",
          connectedAt: "2026-08-30T00:00:00.000Z",
        },
      },
      visibleFeeds: ["readLater", "subscribed"],
      createdAt: "2026-08-30T00:00:00.000Z",
      updatedAt: "2026-08-30T00:00:00.000Z",
    };
    const merged = mergePreferencesRecord(
      { rssArticleOpenMode: "reader" },
      previous,
      "2026-08-31T00:00:00.000Z",
    );
    expect(merged.readLaterService).toBe("semble");
    expect(merged.readLaterConnections?.semble).toEqual(
      previous.readLaterConnections?.semble,
    );
    expect(merged.rssArticleOpenMode).toBe("reader");
  });
});

describe("collection constants", () => {
  it("folder collection ID matches lexicon", () => {
    expect(COLLECTION_FOLDER).toBe("app.thesocialwire.folder");
  });

  it("publicationPrefs collection ID matches lexicon", () => {
    expect(COLLECTION_PUB_PREFS).toBe("app.thesocialwire.publicationPrefs");
  });

  it("preferences collection ID matches lexicon", () => {
    expect(COLLECTION_PREFERENCES).toBe("app.thesocialwire.preferences");
  });

  it("standard.site subscription collection ID matches lexicon", () => {
    expect(COLLECTION_STANDARD_SITE_SUBSCRIPTION).toBe(
      "site.standard.graph.subscription"
    );
  });

  it("standard.site recommend collection ID matches lexicon", () => {
    expect(STANDARD_SITE_RECOMMEND_COLLECTION).toBe(
      "site.standard.graph.recommend"
    );
  });

  it("Skyreader subscription collection mirrors upstream lexicon", () => {
    expect(COLLECTION_SKYREADER_FEED_SUBSCRIPTION).toBe(
      "app.skyreader.feed.subscription"
    );
  });

  it("my pseudo-folder URI is stable", () => {
    expect(PSEUDO_FOLDER_MY_URI).toBe("__my__");
    expect(rkeyFromURI(PSEUDO_FOLDER_MY_URI)).toBe(PSEUDO_FOLDER_MY_URI);
  });
});

describe("Skyreader feed subscription records", () => {
  it("defaults manual additions to The Social Wire", () => {
    expect(
      skyreaderFeedSubscriptionRecord(
        { feedUrl: "https://example.com/feed.xml" },
        "2026-08-29T00:00:00.000Z"
      )
    ).toMatchObject({
      feedUrl: "https://example.com/feed.xml",
      source: "the-social-wire",
      sourceType: "rss",
    });
  });

  it("records OPML as the source and trims optional metadata", () => {
    expect(
      skyreaderFeedSubscriptionRecord(
        {
          feedUrl: "https://example.com/feed.xml",
          title: " Example Feed ",
          siteUrl: " https://example.com ",
          source: "opml",
        },
        "2026-08-29T00:00:00.000Z"
      )
    ).toEqual({
      $type: COLLECTION_SKYREADER_FEED_SUBSCRIPTION,
      createdAt: "2026-08-29T00:00:00.000Z",
      updatedAt: "2026-08-29T00:00:00.000Z",
      feedUrl: "https://example.com/feed.xml",
      title: "Example Feed",
      siteUrl: "https://example.com",
      source: "opml",
      sourceType: "rss",
    });
  });
});

describe("mergeExternalsAndItemsToHttpsRows", () => {
  const did = "did:plc:testuser";

  const extUri = `at://${did}/${COLLECTION_LATR_SAVED_EXTERNAL}/EXTKEYXYZ`;
  const external: LatrSavedExternalRecord = {
    $type: COLLECTION_LATR_SAVED_EXTERNAL,
    url: "https://example.com/foo?utm_source=x",
    normalizedUrl: "https://example.com/foo",
    fingerprint: "abc",
    createdAt: "2026-01-01T00:00:00.000Z",
    title: "Example",
  };

  it("pairs an item subject with its external wrapper and keeps newest queued save only", () => {
    const externals = [{ uri: extUri, cid: "cid1", value: external }];
    const items = [
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/itemOld`,
        cid: "ci",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri: extUri,
          savedAt: "2026-01-01T00:00:00.000Z",
        } satisfies LatrSavedItemRecord,
      },
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/itemNew`,
        cid: "ci2",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri: extUri,
          savedAt: "2026-06-01T12:00:00.000Z",
        } satisfies LatrSavedItemRecord,
      },
    ];

    const rows = mergeExternalsAndItemsToHttpsRows(externals, items);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("external");
    expect(rows[0].savedAt).toBe("2026-06-01T12:00:00.000Z");
    if (rows[0].kind !== "external") throw new Error("Expected external row");
    expect(rows[0].externalRkey).toBe("EXTKEYXYZ");
    expect(rows[0].normalizedUrl).toBe("https://example.com/foo");
  });

  it("keeps items whose subjects are native ATProto records", () => {
    const externals = [{ uri: extUri, cid: "cid1", value: external }];
    const subjectUri = `at://${did}/app.bsky.feed.post/native`;
    const items = [
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/native`,
        cid: "cx",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri,
          savedAt: "2026-06-01T12:00:00.000Z",
        } satisfies LatrSavedItemRecord,
      },
    ];
    const rows = mergeExternalsAndItemsToHttpsRows(externals, items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "native",
      itemRkey: "native",
      subjectUri,
    });
  });

  it("preserves item state on merged rows", () => {
    const externals = [{ uri: extUri, cid: "cid1", value: external }];
    const items = [
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/archived`,
        cid: "cx",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri: extUri,
          savedAt: "2026-06-01T12:00:00.000Z",
          state: "archived",
          tags: ["Research", "Weekend"],
        } satisfies LatrSavedItemRecord,
      },
    ];

    expect(mergeExternalsAndItemsToHttpsRows(externals, items)[0].state).toBe(
      "archived"
    );
    expect(mergeExternalsAndItemsToHttpsRows(externals, items)[0].tags).toEqual([
      "Research",
      "Weekend",
    ]);
  });

  it("merges external metadata with item preview fallbacks", () => {
    const externals = [
      {
        uri: extUri,
        cid: "cid1",
        value: {
          ...external,
          site: "example.com",
          author: "Jane",
          image: "https://example.com/thumb.jpg",
        },
      },
    ];
    const items = [
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/item1`,
        cid: "cx",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri: extUri,
          savedAt: "2026-06-01T12:00:00.000Z",
          previewExcerpt: "Preview excerpt",
        } satisfies LatrSavedItemRecord,
      },
    ];

    const row = mergeExternalsAndItemsToHttpsRows(externals, items)[0];
    expect(row.kind).toBe("external");
    if (row.kind !== "external") throw new Error("Expected external row");
    expect(row.site).toBe("example.com");
    expect(row.author).toBe("Jane");
    expect(row.image).toBe("https://example.com/thumb.jpg");
    expect(row.excerpt).toBe("Preview excerpt");
  });
});

describe("filterMergedLatrSavesByState", () => {
  const did = "did:plc:testuser";
  const extUri = `at://${did}/${COLLECTION_LATR_SAVED_EXTERNAL}/EXTKEYXYZ`;

  function row(state?: "unread" | "archived") {
    return {
      kind: "external" as const,
      normalizedUrl: "https://example.com/foo",
      url: "https://example.com/foo",
      savedAt: "2026-06-01T12:00:00.000Z",
      externalRkey: "EXTKEYXYZ",
      itemRkey: "item1",
      externalUri: extUri,
      itemUri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/item1`,
      subjectUri: extUri,
      ...(state ? { state } : {}),
    };
  }

  it("returns active rows when state is missing or unread", () => {
    const rows = [row(), row("unread"), row("archived")];
    expect(filterMergedLatrSavesByState(rows, "active")).toHaveLength(2);
  });

  it("returns only archived rows for archived filter", () => {
    const rows = [row(), row("archived")];
    expect(filterMergedLatrSavesByState(rows, "archived")).toEqual([
      row("archived"),
    ]);
  });
});

describe("mergedLatrSavesFromGatewayItems", () => {
  const did = "did:plc:testuser";
  const extUri = `at://${did}/${COLLECTION_LATR_SAVED_EXTERNAL}/EXTKEYXYZ`;

  it("builds external rows from item preview fields without listing externals on PDS", () => {
    const rows = mergedLatrSavesFromGatewayItems([
      {
        uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/item1`,
        cid: "cid",
        value: {
          $type: COLLECTION_LATR_SAVED_ITEM,
          subjectUri: extUri,
          savedAt: "2026-06-01T12:00:00.000Z",
          linkedWebUrl: "https://example.com/foo",
          previewTitle: "Example",
        },
      },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("external");
    if (rows[0].kind !== "external") throw new Error("Expected external row");
    expect(rows[0].normalizedUrl).toBe("https://example.com/foo");
    expect(rows[0].title).toBe("Example");
  });
});

describe("mergeGatewayItemsWithExternalRecords", () => {
  const did = "did:plc:testuser";
  const extUri = `at://${did}/${COLLECTION_LATR_SAVED_EXTERNAL}/EXTKEYXYZ`;

  it("hydrates sparse gateway external items from PDS external wrappers", () => {
    const rows = mergeGatewayItemsWithExternalRecords(
      [
        {
          uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/item1`,
          cid: "cid",
          value: {
            $type: COLLECTION_LATR_SAVED_ITEM,
            subjectUri: extUri,
            savedAt: "2026-06-01T12:00:00.000Z",
          },
        },
      ],
      [
        {
          uri: extUri,
          cid: "extcid",
          value: {
            $type: COLLECTION_LATR_SAVED_EXTERNAL,
            url: "https://example.com/foo?utm_source=x",
            normalizedUrl: "https://example.com/foo",
            fingerprint: "abc",
            createdAt: "2026-01-01T00:00:00.000Z",
            title: "Hydrated title",
          },
        },
      ]
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("external");
    if (rows[0].kind !== "external") throw new Error("Expected external row");
    expect(rows[0].url).toBe("https://example.com/foo?utm_source=x");
    expect(rows[0].normalizedUrl).toBe("https://example.com/foo");
    expect(rows[0].title).toBe("Hydrated title");
  });

  it("falls back to gateway preview fields when the external wrapper is absent", () => {
    const rows = mergeGatewayItemsWithExternalRecords(
      [
        {
          uri: `at://${did}/${COLLECTION_LATR_SAVED_ITEM}/item1`,
          cid: "cid",
          value: {
            $type: COLLECTION_LATR_SAVED_ITEM,
            subjectUri: extUri,
            savedAt: "2026-06-01T12:00:00.000Z",
            linkedWebUrl: "https://example.com/foo",
            previewTitle: "Preview title",
          },
        },
      ],
      []
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("external");
    if (rows[0].kind !== "external") throw new Error("Expected external row");
    expect(rows[0].url).toBe("https://example.com/foo");
    expect(rows[0].title).toBe("Preview title");
  });
});
