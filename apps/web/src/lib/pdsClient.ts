/**
 * XRPC helper for reading and writing The Social Wire's ATProto records
 * directly on the user's PDS.
 *
 * Constructs a @atproto/api Agent from an OAuthSession (as documented at
 * https://github.com/bluesky-social/atproto/tree/main/packages/oauth/oauth-client-browser).
 * The agent handles DPoP signing and transparent token refresh.
 */

import type { VerificationPreferences } from "./socialVerification";
import type { SocialTerminology } from "./socialTerminology";
import { withPreferenceWriteLock } from "./preferenceWriteLock";
import type { ReaderFeedPosition } from "./readerFeedPosition";
import { TID } from "@atproto/common-web";
import { HISTORICAL_SUBSCRIPTION_SPACE, SkyreaderSubscriptionSpace } from "./skyreaderSubscriptionSpace";
import { assertShareableFeedUrl, skyreaderRecordSource, type SkyreaderDestination } from "./skyreaderSubscriptionScope";
import { Agent } from "@atproto/api";
import { personalConfigurationRepository } from "@/lib/personalConfigurationRepository";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { AccentColorPreference, ThemePreference } from "@/lib/appearance";
import {
  STANDARD_READER_LIST_COLLECTION,
  STANDARD_READER_LIST_SAVE_COLLECTION,
  isStandardReaderListSaveRecord,
  parseStandardReaderListUri,
  standardReaderListSaveRkey,
  standardReaderListRecord,
  type CreateStandardReaderListInput,
  type StandardReaderListSaveRecord,
} from "@/lib/standardReaderList";

import {
  resolveLatrSaveRowDisplay,
} from "@/lib/latrSaveMetadataBackfill";
import { LatrBookmarksClient } from "@/lib/latrBookmarks";
import { normalizeHttpUrlToHttps } from "@/lib/publicResourceUrl";
import {
  parseAtUri,
  PUBLICATION_RECORD_COLLECTIONS,
} from "@/lib/atprotoClient";
import {
  latrExternalRkeyFromNormalizedUrl,
  latrFingerprintFromNormalizedUrl,
  latrItemRkeyFromSubjectUri,
  normalizeLatrHttpsUrl,
} from "@/lib/latrSavedUrls";
import {
  legacyIOSLatrExternalRkey,
} from "@/lib/legacyRecordKeys";
import {
  STANDARD_SITE_RECOMMEND_COLLECTION,
  standardSiteRecommendDocumentUri,
  type StandardSiteRecommendRecord,
} from "@/lib/standardSiteRecommendation";
import {
  MAX_USER_INPUT_PHOTOS,
  USER_INPUT_DISCUSSION_COLLECTION,
  USER_INPUT_UPVOTE_COLLECTION,
  type UserInputStrongRef,
} from "@/lib/userInputFeedback";

// ── Lexicon collection IDs ────────────────────────────────────────────────────

export const COLLECTION_FOLDER = "app.thesocialwire.folder";
export const COLLECTION_PUB_PREFS = "app.thesocialwire.publicationPrefs";
export const COLLECTION_PREFERENCES = "app.thesocialwire.preferences";
export const COLLECTION_STANDARD_SITE_SUBSCRIPTION =
  "site.standard.graph.subscription";
/** Skyreader RSS/Atom subscriptions (writes require OAuth repo scope). */
export const COLLECTION_SKYREADER_FEED_SUBSCRIPTION =
  "app.skyreader.feed.subscription";
import {
  COLLECTION_LATR_SAVED_EXTERNAL,
  COLLECTION_LATR_SAVED_ITEM,
  LEGACY_COLLECTION_LATR_SAVED_EXTERNAL,
  LEGACY_COLLECTION_LATR_SAVED_ITEM,
  parseLatrExternalSubject,
} from "@/lib/latrCollections";

export {
  COLLECTION_LATR_SAVED_EXTERNAL,
  COLLECTION_LATR_SAVED_ITEM,
  LEGACY_COLLECTION_LATR_SAVED_EXTERNAL,
  LEGACY_COLLECTION_LATR_SAVED_ITEM,
} from "@/lib/latrCollections";
export const PREFERENCES_RKEY = "self";

/** Sidebar pseudo-folder URI (not a real `app.thesocialwire.folder` record). */
export const PSEUDO_FOLDER_MY_URI = "__my__";

// ── Record types ──────────────────────────────────────────────────────────────

export interface FolderRecord {
  $type: typeof COLLECTION_FOLDER;
  name: string;
  sortOrder?: number;
  icon?: string;
  iconImage?: string;
  createdAt: string;
}

export interface PublicationPrefsRecord {
  $type: typeof COLLECTION_PUB_PREFS;
  publicationId: string;
  folderId?: string;
  sortOrder?: number;
  hidden?: boolean;
  createdAt: string;
}

export interface PublicationSubscriptionRecord {
  $type: typeof COLLECTION_STANDARD_SITE_SUBSCRIPTION;
  publication: string;
}

export interface SkyreaderFeedSubscriptionRecord {
  $type: typeof COLLECTION_SKYREADER_FEED_SUBSCRIPTION;
  createdAt: string;
  updatedAt?: string;
  feedUrl?: string;
  title?: string;
  siteUrl?: string;
  category?: string;
  tags?: string[];
  source?: string;
  sourceType?: string;
  subjectDid?: string;
  collectionNsid?: string;
  customTitle?: string;
  customIconUrl?: string;
  externalRef?: string;
}

export interface CreateSkyreaderFeedSubscriptionInput {
  feedUrl: string;
  title?: string;
  siteUrl?: string;
  customIconUrl?: string;
  source?: "opml" | "the-social-wire";
  destination?: SkyreaderDestination;
  category?: string;
}

export function skyreaderFeedSubscriptionRecord(
  input: CreateSkyreaderFeedSubscriptionInput,
  now = new Date().toISOString()
): SkyreaderFeedSubscriptionRecord {
  return {
    $type: COLLECTION_SKYREADER_FEED_SUBSCRIPTION,
    createdAt: now,
    updatedAt: now,
    feedUrl: input.feedUrl,
    source: input.source ?? "the-social-wire",
    ...(input.category && { category: input.category }),
    sourceType: "rss",
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    ...(input.siteUrl?.trim() ? { siteUrl: input.siteUrl.trim() } : {}),
    ...(input.customIconUrl?.trim()
      ? { customIconUrl: input.customIconUrl.trim() }
      : {}),
  };
}

export type ReadLaterServicePreference =
  | "latr-link"
  | "latrkit"
  | "semble"
  | "instapaper"
  | "omnivore"
  | "readwise-reader"
  | "raindrop";

export interface ReadLaterConnectionPreference {
  connectedAt?: string;
  accountLabel?: string;
}

export interface SembleReadLaterConnectionPreference {
  collectionUri: string;
  collectionName: string;
  connectedAt: string;
}

export interface ReadLaterConnectionsPreference {
  instapaper?: ReadLaterConnectionPreference;
  omnivore?: ReadLaterConnectionPreference;
  "readwise-reader"?: ReadLaterConnectionPreference;
  raindrop?: ReadLaterConnectionPreference;
  semble?: SembleReadLaterConnectionPreference;
}

export interface PreferencesRecord {
  feedPositions?: Record<string, ReaderFeedPosition>;
  $type: typeof COLLECTION_PREFERENCES;
  readLaterService?: ReadLaterServicePreference;
  readLaterConnections?: ReadLaterConnectionsPreference;
  visibleFeeds?: Array<"readLater" | "archive" | "subscribed" | "following">;
  showWire?: boolean;
  showCircle?: boolean;
  showFinance?: boolean;
  showSports?: boolean;
  showSocial?: boolean;
  showToolsSection?: boolean;
  hiddenTools?: string[];
  showPodcasts?: boolean;
  hideSportsScores?: boolean;
  hideFinancePerformance?: boolean;
  hideFinanceCrypto?: boolean;
  showTopLevelFeedUnreadCounts?: boolean;
  feedsWithUnreadCounts?: Array<
    "readLater" | "archive" | "subscribed" | "following"
  >;
  rssArticleOpenMode?: "reader" | "original";
  automaticallyMarkAsRead?: boolean;
  verification?: VerificationPreferences;
  sidebarExpandedKeys?: string[];
  socialSettings?: Record<string, unknown>;
  savedFeedPosts?: boolean;
  socialTerminology?: Partial<SocialTerminology>;
  webAppearance?: { theme: ThemePreference; lightSepia?: boolean; darkCharcoal?: boolean; font: "sans" | "serif" | "mono"; fontFamily: "system" | "geist"; boldText: boolean; lowercaseUi?: boolean; accentColor?: AccentColorPreference; glowIntensity?: number; showCompanions?: boolean };
  appleAppearance?: { theme: ThemePreference | "sepia" | "charcoal"; glowEnabled?: boolean; font: "rounded" | "serif" | "mono"; accentColor: string; boldText: boolean };
  articleLabelPreferences?: Partial<Record<"sexual" | "ai-generated", "show" | "warn" | "hide">>;
  createdAt: string;
  updatedAt: string;
}

export type PreferencesUpdates = Partial<
  Pick<
    PreferencesRecord,
    | "readLaterService"
    | "readLaterConnections"
    | "visibleFeeds"
    | "showWire"
    | "showCircle"
    | "showFinance"
    | "showSports"
    | "showSocial"
    | "showToolsSection"
    | "hiddenTools"
    | "showPodcasts"
    | "hideSportsScores"
    | "hideFinancePerformance"
    | "hideFinanceCrypto"
    | "showTopLevelFeedUnreadCounts"
    | "feedsWithUnreadCounts"
    | "rssArticleOpenMode"
    | "automaticallyMarkAsRead"
    | "articleLabelPreferences"
    | "webAppearance"
    | "appleAppearance"
  >
>;

export function mergePreferencesRecord(
  updates: PreferencesUpdates,
  previous: PreferencesRecord | null | undefined,
  now = new Date().toISOString(),
): PreferencesRecord {
  return {
    $type: COLLECTION_PREFERENCES,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    ...(previous?.readLaterService
      ? { readLaterService: previous.readLaterService }
      : {}),
    ...(previous?.readLaterConnections
      ? { readLaterConnections: previous.readLaterConnections }
      : {}),
    ...(previous?.visibleFeeds ? { visibleFeeds: previous.visibleFeeds } : {}),
    ...(previous?.showWire !== undefined ? { showWire: previous.showWire } : {}),
    ...(previous?.showCircle !== undefined ? { showCircle: previous.showCircle } : {}),
    ...(previous?.showToolsSection !== undefined ? { showToolsSection: previous.showToolsSection } : {}),
    ...(previous?.hiddenTools ? { hiddenTools: previous.hiddenTools } : {}),
    ...(previous?.showSocial !== undefined ? { showSocial: previous.showSocial } : {}),
    ...(previous?.showPodcasts !== undefined ? { showPodcasts: previous.showPodcasts } : {}),
    ...(previous?.showSports !== undefined ? { showSports: previous.showSports } : {}),
    ...(previous?.hideSportsScores !== undefined ? { hideSportsScores: previous.hideSportsScores } : {}),
    ...(previous?.showFinance !== undefined ? { showFinance: previous.showFinance } : {}),
    ...(previous?.hideFinancePerformance !== undefined ? { hideFinancePerformance: previous.hideFinancePerformance } : {}),
    ...(previous?.hideFinanceCrypto !== undefined ? { hideFinanceCrypto: previous.hideFinanceCrypto } : {}),
    ...(previous?.showTopLevelFeedUnreadCounts !== undefined
      ? {
          showTopLevelFeedUnreadCounts:
            previous.showTopLevelFeedUnreadCounts,
        }
      : {}),
    ...(previous?.feedsWithUnreadCounts
      ? { feedsWithUnreadCounts: previous.feedsWithUnreadCounts }
      : {}),
    ...(previous?.rssArticleOpenMode
      ? { rssArticleOpenMode: previous.rssArticleOpenMode }
      : {}),
    ...(previous?.automaticallyMarkAsRead !== undefined
      ? { automaticallyMarkAsRead: previous.automaticallyMarkAsRead }
      : {}),
    ...(previous?.feedPositions ? { feedPositions: previous.feedPositions } : {}),
    ...(previous?.articleLabelPreferences ? { articleLabelPreferences: previous.articleLabelPreferences } : {}),
    ...(previous?.verification ? { verification: previous.verification } : {}),
    ...(previous?.sidebarExpandedKeys ? { sidebarExpandedKeys: previous.sidebarExpandedKeys } : {}),
    ...(previous?.socialSettings ? { socialSettings: previous.socialSettings } : {}),
    ...(typeof previous?.savedFeedPosts === "boolean" ? { savedFeedPosts: previous.savedFeedPosts } : {}),
    ...(previous?.socialTerminology ? { socialTerminology: previous.socialTerminology } : {}),
    ...(previous?.webAppearance ? { webAppearance: previous.webAppearance } : {}),
    ...(previous?.appleAppearance ? { appleAppearance: previous.appleAppearance } : {}),
    ...updates,
  };
}

export interface LatrSavedExternalRecord {
  $type: typeof COLLECTION_LATR_SAVED_EXTERNAL;
  url: string;
  normalizedUrl: string;
  fingerprint: string;
  createdAt: string;
  title?: string;
  excerpt?: string;
  site?: string;
  image?: string;
  language?: string;
  publishedAt?: string;
  author?: string;
}

export interface LatrSavedItemRecord {
  $type: typeof COLLECTION_LATR_SAVED_ITEM;
  subjectUri: string;
  savedAt: string;
  state?: "unread" | "archived";
  tags?: string[];
  note?: string;
  lastOpenedAt?: string;
  linkedWebUrl?: string;
  previewTitle?: string;
  previewExcerpt?: string;
  previewSite?: string;
  previewImage?: string;
  previewAuthor?: string;
}

/** Which saved-link rows to include when listing merged PDS saves. */
export type LatrSaveListState = "active" | "archived" | "all";

export interface LatrSaveMetadata {
  contentLabels?: string[];
  title?: string;
  excerpt?: string;
  image?: string;
  site?: string;
  author?: string;
  publishedAt?: string;
  language?: string;
  linkedWebUrl?: string;
}

export type MergedLatrSave =
  | {
      kind: "external";
      normalizedUrl: string;
      /** Original URL preserved on wrapper (typically HTTPS-promoted). */
      url: string;
      savedAt: string;
      externalRkey: string;
      itemRkey: string;
      externalUri: string;
      itemUri: string;
      subjectUri: string;
      tags?: string[];
      state?: "unread" | "archived";
      lastOpenedAt?: string;
      contentLabels?: string[];
      title?: string;
      excerpt?: string;
      image?: string;
      site?: string;
      author?: string;
      publishedAt?: string;
      language?: string;
      linkedWebUrl?: string;
    }
  | {
      kind: "native";
      savedAt: string;
      itemRkey: string;
      itemUri: string;
      subjectUri: string;
      tags?: string[];
      state?: "unread" | "archived";
      lastOpenedAt?: string;
      contentLabels?: string[];
      title?: string;
      excerpt?: string;
      url?: string;
      image?: string;
      site?: string;
      author?: string;
      publishedAt?: string;
      language?: string;
      linkedWebUrl?: string;
    };

export interface MergedLatrHttpsSave {
  kind: "external";
  normalizedUrl: string;
  /** Original URL preserved on wrapper (typically HTTPS-promoted). */
  url: string;
  savedAt: string;
  externalRkey: string;
  itemRkey: string;
  externalUri: string;
  itemUri: string;
  subjectUri: string;
  state?: "unread" | "archived";
  title?: string;
  excerpt?: string;
  image?: string;
  site?: string;
  author?: string;
  publishedAt?: string;
  language?: string;
  linkedWebUrl?: string;
}

function mergeLatrSaveMetadata(
  external: LatrSavedExternalRecord | undefined,
  item: LatrSavedItemRecord
): LatrSaveMetadata {
  return {
    title: item.previewTitle?.trim() || external?.title?.trim() || undefined,
    excerpt: item.previewExcerpt?.trim() || external?.excerpt?.trim() || undefined,
    image: item.previewImage?.trim() || external?.image?.trim() || undefined,
    site: item.previewSite?.trim() || external?.site?.trim() || undefined,
    author: item.previewAuthor?.trim() || external?.author?.trim() || undefined,
    publishedAt: external?.publishedAt?.trim() || undefined,
    language: external?.language?.trim() || undefined,
    linkedWebUrl: item.linkedWebUrl?.trim() || undefined,
  };
}

/** Filter merged rows by queue state (`unread` and missing state count as active). */
export function filterMergedLatrSavesByState(
  rows: MergedLatrSave[],
  state: LatrSaveListState
): MergedLatrSave[] {
  return rows.filter((row) => {
    const itemState = row.state ?? "unread";
    if (state === "all") return true;
    if (state === "archived") return itemState === "archived";
    return itemState !== "archived";
  });
}

export interface RepoRecord<T> {
  /** Present for records held in an access-controlled ATProto Space. */
  space?: string;
  uri: string;
  cid: string;
  value: T;
}

const LATR_SAVED_EXTERNAL_COLLECTIONS = [
  COLLECTION_LATR_SAVED_EXTERNAL,
  LEGACY_COLLECTION_LATR_SAVED_EXTERNAL,
] as const;

const LATR_SAVED_ITEM_COLLECTIONS = [
  COLLECTION_LATR_SAVED_ITEM,
  LEGACY_COLLECTION_LATR_SAVED_ITEM,
] as const;

async function listRepoRecords<T>(
  agent: Agent,
  repoDid: string,
  collection: string,
  signal?: AbortSignal
): Promise<RepoRecord<T>[]> {
  const all: RepoRecord<T>[] = [];
  let cursor: string | undefined;
  do {
    signal?.throwIfAborted();
    const response = await agent.api.com.atproto.repo.listRecords({
      repo: repoDid,
      collection,
      limit: 100,
      cursor,
    });
    all.push(...(response.data.records as unknown as RepoRecord<T>[]));
    cursor = response.data.cursor ?? undefined;
  } while (cursor);
  return all;
}

/**
 * Pairs queue items with HTTPS external wrappers and keeps native ATProto subjects as rows.
 */
export function mergeExternalsAndItemsToHttpsRows(
  externals: RepoRecord<LatrSavedExternalRecord>[],
  items: RepoRecord<LatrSavedItemRecord>[]
): MergedLatrSave[] {
  const externalsByRkey = new Map(
    externals.map((rec) => [rkeyFromURI(rec.uri), rec] as const)
  );

  const rows: MergedLatrSave[] = [];

  for (const itemRec of items) {
    const { subjectUri, savedAt } = itemRec.value;
    const externalSubject = parseLatrExternalSubject(subjectUri);
    if (!externalSubject) {
      const metadata = mergeLatrSaveMetadata(undefined, itemRec.value);
      rows.push({
        kind: "native",
        savedAt,
        itemRkey: rkeyFromURI(itemRec.uri),
        itemUri: itemRec.uri,
        subjectUri,
        ...(itemRec.value.tags ? { tags: itemRec.value.tags } : {}),
        ...(itemRec.value.state ? { state: itemRec.value.state } : {}),
        ...(itemRec.value.lastOpenedAt ? { lastOpenedAt: itemRec.value.lastOpenedAt } : {}),
        ...metadata,
      });
      continue;
    }
    const { externalRkey } = externalSubject;

    const ext = externalsByRkey.get(externalRkey);
    if (!ext) continue;

    rows.push({
      kind: "external",
      normalizedUrl: ext.value.normalizedUrl,
      url: ext.value.url,
      savedAt,
      externalRkey: rkeyFromURI(ext.uri),
      itemRkey: rkeyFromURI(itemRec.uri),
      externalUri: ext.uri,
      itemUri: itemRec.uri,
      subjectUri,
      ...(itemRec.value.tags ? { tags: itemRec.value.tags } : {}),
      ...(itemRec.value.state ? { state: itemRec.value.state } : {}),
      ...(itemRec.value.lastOpenedAt ? { lastOpenedAt: itemRec.value.lastOpenedAt } : {}),
      ...mergeLatrSaveMetadata(ext.value, itemRec.value),
    });
  }

  rows.sort((a, b) => {
    const ta = Date.parse(a.savedAt);
    const tb = Date.parse(b.savedAt);
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });

  const seen = new Set<string>();
  const deduped: MergedLatrSave[] = [];
  for (const row of rows) {
    const k =
      row.kind === "external"
        ? `external:${row.normalizedUrl.toLowerCase()}`
        : `native:${row.subjectUri}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(row);
  }

  return deduped;
}

/**
 * Build merged saved-link rows from gateway `GET /v1/latr/saves` item records.
 * External wrapper URLs come from item preview / linkedWebUrl fields (no direct PDS list).
 */
export function mergedLatrSavesFromGatewayItems(
  items: RepoRecord<LatrSavedItemRecord>[]
): MergedLatrSave[] {
  const rows: MergedLatrSave[] = [];

  for (const itemRec of items) {
    const { subjectUri, savedAt } = itemRec.value;
    const externalSubject = parseLatrExternalSubject(subjectUri);
    if (!externalSubject) {
      const metadata = mergeLatrSaveMetadata(undefined, itemRec.value);
      rows.push({
        kind: "native",
        savedAt,
        itemRkey: rkeyFromURI(itemRec.uri),
        itemUri: itemRec.uri,
        subjectUri,
        ...(itemRec.value.tags ? { tags: itemRec.value.tags } : {}),
        ...(itemRec.value.state ? { state: itemRec.value.state } : {}),
        ...(itemRec.value.lastOpenedAt ? { lastOpenedAt: itemRec.value.lastOpenedAt } : {}),
        ...metadata,
      });
      continue;
    }

    const { externalRkey } = externalSubject;
    const linked = itemRec.value.linkedWebUrl?.trim();
    const normalized = linked ? normalizeLatrHttpsUrl(linked) : null;
    const metadata = mergeLatrSaveMetadata(undefined, itemRec.value);

    rows.push({
      kind: "external",
      normalizedUrl: normalized ?? linked ?? subjectUri,
      url: linked ?? normalized ?? subjectUri,
      savedAt,
      externalRkey,
      itemRkey: rkeyFromURI(itemRec.uri),
      externalUri: subjectUri,
      itemUri: itemRec.uri,
      subjectUri,
      ...(itemRec.value.tags ? { tags: itemRec.value.tags } : {}),
      ...(itemRec.value.state ? { state: itemRec.value.state } : {}),
      ...(itemRec.value.lastOpenedAt ? { lastOpenedAt: itemRec.value.lastOpenedAt } : {}),
      ...metadata,
    });
  }

  rows.sort((a, b) => {
    const ta = Date.parse(a.savedAt);
    const tb = Date.parse(b.savedAt);
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });

  const seen = new Set<string>();
  const deduped: MergedLatrSave[] = [];
  for (const row of rows) {
    const k =
      row.kind === "external"
        ? `external:${row.normalizedUrl.toLowerCase()}`
        : `native:${row.subjectUri}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(row);
  }

  return deduped;
}

export function mergeGatewayItemsWithExternalRecords(
  items: RepoRecord<LatrSavedItemRecord>[],
  externals: RepoRecord<LatrSavedExternalRecord>[]
): MergedLatrSave[] {
  const hydrated = mergeExternalsAndItemsToHttpsRows(externals, items);
  const fallback = mergedLatrSavesFromGatewayItems(items);
  const hydratedSubjects = new Set(hydrated.map((row) => row.subjectUri));
  return [
    ...hydrated,
    ...fallback.filter((row) => !hydratedSubjects.has(row.subjectUri)),
  ].sort((a, b) => {
    const ta = Date.parse(a.savedAt);
    const tb = Date.parse(b.savedAt);
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
}

// ── Client class ──────────────────────────────────────────────────────────────

export class PDSClient {
  private agent: Agent;
  private configurationRepository?: ReturnType<typeof personalConfigurationRepository>;
  private get records() { return this.configurationRepository ??= personalConfigurationRepository(this.oauthSession, this.agent.api.com.atproto.repo); }
  private did: string;
  private oauthSession: OAuthSession;

  /**
   * @param oauthSession  The OAuthSession returned by BrowserOAuthClient.restore() / init()
   * @param did           The authenticated user's DID
   */
  constructor(oauthSession: OAuthSession, did: string) {
    // new Agent(oauthSession) is the officially documented pattern:
    // https://github.com/bluesky-social/atproto/tree/main/packages/oauth/oauth-client-browser
    this.agent = new Agent(oauthSession);
    this.configurationRepository = personalConfigurationRepository(oauthSession, this.agent.api.com.atproto.repo);
    this.did = did;
    this.oauthSession = oauthSession;
  }

  /** Authenticated viewer DID (for one-shot migration guards). */
  get viewerDid(): string {
    return this.did;
  }

  private assertStandardReaderViewer(): void {
    if (this.oauthSession.did !== this.did) {
      throw new Error("The signed-in account changed. Refresh before updating lists.");
    }
  }

  private async standardReaderListSaves(): Promise<RepoRecord<StandardReaderListSaveRecord>[]> {
    this.assertStandardReaderViewer();
    const records: RepoRecord<StandardReaderListSaveRecord>[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      this.assertStandardReaderViewer();
      const page = await this.records.listRecords({
        repo: this.did, collection: STANDARD_READER_LIST_SAVE_COLLECTION, limit: 100, cursor,
      });
      const prefix = `at://${this.did}/${STANDARD_READER_LIST_SAVE_COLLECTION}/`;
      for (const record of page.data.records) {
        if (record.uri.startsWith(prefix) && /^[A-Za-z0-9._~:-]{1,512}$/.test(record.uri.slice(prefix.length)) &&
          record.value && typeof record.value === "object") {
          records.push(record as unknown as RepoRecord<StandardReaderListSaveRecord>);
        }
      }
      cursor = page.data.cursor;
      if (cursor && cursors.has(cursor)) throw new Error("List saves could not be read completely.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    this.assertStandardReaderViewer();
    return records;
  }

  async saveStandardReaderList(input: string): Promise<{ uri: string; cid: string }> {
    const list = parseStandardReaderListUri(input);
    if (!list) throw new Error("Enter a Standard Reader list AT URI.");
    const existing = (await this.standardReaderListSaves()).find(record =>
      isStandardReaderListSaveRecord(record.value) && record.value.list === list);
    if (existing) return { uri: existing.uri, cid: existing.cid };
    const rkey = await standardReaderListSaveRkey(list);
    this.assertStandardReaderViewer();
    const result = await this.records.putRecord({
      repo: this.did, collection: STANDARD_READER_LIST_SAVE_COLLECTION, rkey,
      record: { $type: STANDARD_READER_LIST_SAVE_COLLECTION, list, createdAt: new Date().toISOString() },
    });
    this.assertStandardReaderViewer();
    return { uri: result.data.uri, cid: result.data.cid };
  }

  async createStandardReaderList(input: CreateStandardReaderListInput): Promise<{ uri: string; cid: string }> {
    this.assertStandardReaderViewer();
    const record = standardReaderListRecord(input);
    // The PDS assigns the list's TID record key; a deterministic save key is not a list identity.
    const result = await this.records.createRecord({
      repo: this.did,
      collection: STANDARD_READER_LIST_COLLECTION,
      record: record as unknown as Record<string, unknown>,
    });
    this.assertStandardReaderViewer();
    const uri = parseStandardReaderListUri(result.data.uri);
    if (!uri?.startsWith(`at://${this.did}/${STANDARD_READER_LIST_COLLECTION}/`)) {
      throw new Error("The PDS returned an invalid list reference. Refresh Lists before trying again.");
    }
    return { uri, cid: result.data.cid };
  }

  async deleteOwnedStandardReaderList(input: string): Promise<void> {
    this.assertStandardReaderViewer();
    const uri = parseStandardReaderListUri(input);
    if (!uri?.startsWith(`at://${this.did}/${STANDARD_READER_LIST_COLLECTION}/`)) {
      throw new Error("Only a list created by your signed-in account can be deleted.");
    }
    await this.records.deleteRecord({
      repo: this.did,
      collection: STANDARD_READER_LIST_COLLECTION,
      rkey: rkeyFromURI(uri),
    });
    try {
      this.assertStandardReaderViewer();
      await this.removeStandardReaderList(uri);
    } catch (cause) {
      const failure = cause as { status?: number; message?: string };
      const grantRecovery = failure?.status === 401 || failure?.status === 403 ||
        /scope|permission|unauthor/i.test(failure?.message ?? "");
      throw Object.assign(new Error(
        grantRecovery
          ? "Your list was deleted, but its saved reference could not be removed. Sign out and sign in again, then retry removing the saved reference."
          : "Your list was deleted, but its saved reference could not be removed. Refresh Lists on the original account and retry removing the saved reference.",
        { cause },
      ), { originalDeleted: true });
    }
  }

  async removeStandardReaderList(input: string): Promise<void> {
    const list = parseStandardReaderListUri(input);
    if (!list) throw new Error("Enter a Standard Reader list AT URI.");
    const saves = await this.standardReaderListSaves();
    const keys = new Set(saves.filter(record => record.value.list === list &&
      record.uri.startsWith(`at://${this.did}/${STANDARD_READER_LIST_SAVE_COLLECTION}/`))
      .map(record => rkeyFromURI(record.uri)));
    for (const rkey of keys) {
      this.assertStandardReaderViewer();
      await this.records.deleteRecord({
        repo: this.did, collection: STANDARD_READER_LIST_SAVE_COLLECTION, rkey,
      });
    }
    this.assertStandardReaderViewer();
  }

  async createUserInputFeedback(input: {
    board: UserInputStrongRef;
    title: string;
    body?: string;
    tags?: string[];
    photos?: File[];
  }): Promise<{ uri: string; cid: string }> {
    const createdAt = new Date().toISOString();
    const photos = (input.photos ?? [])
      .filter((photo) => photo.type.startsWith("image/"))
      .slice(0, MAX_USER_INPUT_PHOTOS);
    const images = photos.length
      ? await Promise.all(
          photos.map(async (photo) => ({
            image: (await this.agent.uploadBlob(photo)).data.blob,
            alt: photo.name,
          }))
        )
      : [];
    const response = await this.records.createRecord({
      repo: this.did,
      collection: USER_INPUT_DISCUSSION_COLLECTION,
      record: {
        $type: USER_INPUT_DISCUSSION_COLLECTION,
        space: input.board,
        title: input.title,
        ...(input.body ? { body: input.body } : {}),
        ...(input.tags?.length ? { tags: input.tags } : {}),
        ...(images.length ? { images } : {}),
        createdAt,
      },
    });
    const discussion = { uri: response.data.uri, cid: response.data.cid };

    await this.records.putRecord({
      repo: this.did,
      collection: USER_INPUT_UPVOTE_COLLECTION,
      rkey: rkeyFromURI(discussion.uri),
      record: {
        $type: USER_INPUT_UPVOTE_COLLECTION,
        subject: discussion,
        createdAt: new Date().toISOString(),
      },
    }).catch(() => undefined);

    return discussion;
  }

  // ── Folders ──────────────────────────────────────────────────────────────

  async listFolders(): Promise<RepoRecord<FolderRecord>[]> {
    const folders: RepoRecord<FolderRecord>[] = [], cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const response = await this.records.listRecords({ repo: this.did, collection: COLLECTION_FOLDER, limit: 100, cursor });
      folders.push(...response.data.records as unknown as RepoRecord<FolderRecord>[]);
      cursor = response.data.cursor;
      if (cursor && cursors.has(cursor)) throw new Error("Folder pagination repeated.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return folders;
  }

  async createFolder(
    name: string,
    options: { sortOrder?: number; icon?: string; iconImage?: string } = {}
  ): Promise<{ uri: string; cid: string }> {
    const record: FolderRecord = {
      $type: COLLECTION_FOLDER,
      name,
      sortOrder: options.sortOrder ?? 0,
      ...(options.icon ? { icon: options.icon } : {}),
      ...(options.iconImage ? { iconImage: options.iconImage } : {}),
      createdAt: new Date().toISOString(),
    };

    const response = await this.records.createRecord({
      repo: this.did,
      collection: COLLECTION_FOLDER,
      record: record as unknown as Record<string, unknown>,
    });

    return { uri: response.data.uri, cid: response.data.cid };
  }

  async updateFolder(
    rkey: string,
    updates: Partial<Pick<FolderRecord, "name" | "sortOrder" | "icon" | "iconImage">>
  ): Promise<void> {
    const current = await this.records.getRecord({
      repo: this.did,
      collection: COLLECTION_FOLDER,
      rkey,
    });

    const updated: FolderRecord = {
      ...(current.data.value as unknown as FolderRecord),
      ...updates,
    };
    if (updates.icon !== undefined && !updates.icon.trim()) {
      delete updated.icon;
    }
    if (updates.iconImage !== undefined && !updates.iconImage.trim()) {
      delete updated.iconImage;
    }

    await this.records.putRecord({
      repo: this.did,
      collection: COLLECTION_FOLDER,
      rkey,
      record: updated as unknown as Record<string, unknown>,
    });
  }

  async deleteFolder(rkey: string): Promise<void> {
    await this.records.deleteRecord({
      repo: this.did,
      collection: COLLECTION_FOLDER,
      rkey,
    });
  }

  // ── Publication prefs ─────────────────────────────────────────────────────

  async listPublicationPrefs(): Promise<RepoRecord<PublicationPrefsRecord>[]> {
    const all: RepoRecord<PublicationPrefsRecord>[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const response = await this.records.listRecords({
        repo: this.did,
        collection: COLLECTION_PUB_PREFS,
        limit: 100,
        cursor,
      });
      all.push(
        ...(response.data.records as unknown as RepoRecord<PublicationPrefsRecord>[])
      );
      cursor = response.data.cursor ?? undefined;
      if (cursor && cursors.has(cursor)) throw new Error("Publication preferences pagination repeated.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return all;
  }

  async listPublicationSubscriptions(): Promise<
    RepoRecord<PublicationSubscriptionRecord>[]
  > {
    const all: RepoRecord<PublicationSubscriptionRecord>[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const response = await this.records.listRecords({
        repo: this.did,
        collection: COLLECTION_STANDARD_SITE_SUBSCRIPTION,
        limit: 100,
        cursor,
      });
      all.push(
        ...(response.data.records as unknown as RepoRecord<PublicationSubscriptionRecord>[])
      );
      cursor = response.data.cursor ?? undefined;
      if (cursor && cursors.has(cursor)) throw new Error("Publication subscriptions pagination repeated.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return all;
  }

  /**
   * Subscribe to a standard.site publication via `site.standard.graph.subscription`
   * (`publication`: AT-URI or bare author DID).
   */
  async createPublicationSubscription(input: {
    publication: string;
  }): Promise<{ uri: string; cid: string }> {
    const publication = input.publication.trim();
    if (!publication) throw new Error("Missing publication");

    if (publication.startsWith("at://")) {
      const parsed = parseAtUri(publication);
      if (!parsed || !PUBLICATION_RECORD_COLLECTIONS.has(parsed.collection)) {
        throw new Error(
          "Publication must be a site.standard.publication or com.standard.publication AT-URI"
        );
      }
    } else if (!publication.startsWith("did:")) {
      throw new Error("Publication must be an AT-URI or author DID");
    }

    const record: PublicationSubscriptionRecord = {
      $type: COLLECTION_STANDARD_SITE_SUBSCRIPTION,
      publication,
    };
    const response = await this.records.createRecord({
      repo: this.did,
      collection: COLLECTION_STANDARD_SITE_SUBSCRIPTION,
      record: record as unknown as Record<string, unknown>,
    });
    return { uri: response.data.uri, cid: response.data.cid };
  }

  async deletePublicationSubscription(rkey: string): Promise<void> {
    await this.records.deleteRecord({
      repo: this.did,
      collection: COLLECTION_STANDARD_SITE_SUBSCRIPTION,
      rkey,
    });
  }

  async listStandardSiteRecommendations(): Promise<
    RepoRecord<StandardSiteRecommendRecord>[]
  > {
    const all: RepoRecord<StandardSiteRecommendRecord>[] = [];
    let cursor: string | undefined;
    do {
      const response = await this.records.listRecords({
        repo: this.did,
        collection: STANDARD_SITE_RECOMMEND_COLLECTION,
        limit: 100,
        cursor,
      });
      all.push(
        ...(response.data.records as unknown as RepoRecord<StandardSiteRecommendRecord>[])
      );
      cursor = response.data.cursor ?? undefined;
    } while (cursor);
    return all;
  }

  async createStandardSiteRecommendation(
    document: string
  ): Promise<{ uri: string; cid: string }> {
    const normalizedDocument = standardSiteRecommendDocumentUri(document);
    if (!normalizedDocument) {
      throw new Error(
        "Recommendations require a site.standard.document AT-URI"
      );
    }
    const record: StandardSiteRecommendRecord = {
      $type: STANDARD_SITE_RECOMMEND_COLLECTION,
      document: normalizedDocument,
      createdAt: new Date().toISOString(),
    };
    const response = await this.records.createRecord({
      repo: this.did,
      collection: STANDARD_SITE_RECOMMEND_COLLECTION,
      record: record as unknown as Record<string, unknown>,
    });
    return { uri: response.data.uri, cid: response.data.cid };
  }

  async deleteStandardSiteRecommendation(uriOrRkey: string): Promise<void> {
    await this.records.deleteRecord({
      repo: this.did,
      collection: STANDARD_SITE_RECOMMEND_COLLECTION,
      rkey: rkeyFromURI(uriOrRkey),
    });
  }

  private skyreaderSource(uri: string) {
    const source = skyreaderRecordSource(uri, this.did);
    if (!source || this.oauthSession.did !== this.did) throw new Error("The subscription does not belong to this account.");
    return source;
  }

  async listSkyreaderFeedSubscriptions(publicOnly = false): Promise<RepoRecord<SkyreaderFeedSubscriptionRecord>[]> {
    if (this.oauthSession.did !== this.did) throw new Error("The subscription does not belong to this account.");
    const collection = COLLECTION_SKYREADER_FEED_SUBSCRIPTION;
    const collect = async (page: (cursor?: string) => Promise<{ records: RepoRecord<SkyreaderFeedSubscriptionRecord>[]; cursor?: string }>) => {
      const records: RepoRecord<SkyreaderFeedSubscriptionRecord>[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const result = await page(cursor);
        records.push(...result.records);
        cursor = result.cursor;
        if (cursor && seen.has(cursor)) throw new Error("Repeated subscription list cursor.");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return records;
    };
    const publicPage = async (cursor?: string) => {
      const {data} = await this.agent.api.com.atproto.repo.listRecords({ repo: this.did, collection, limit: 100, cursor });
      return {records: data.records as unknown as RepoRecord<SkyreaderFeedSubscriptionRecord>[], cursor: data.cursor};
    };
    if (publicOnly) return collect(publicPage);

    const [publicRecords, privateRecords, historicalRecords] = await Promise.all([
      collect(publicPage),
      new SkyreaderSubscriptionSpace(this.oauthSession).list(),
      new SkyreaderSubscriptionSpace(this.oauthSession, HISTORICAL_SUBSCRIPTION_SPACE).list(),
    ]);
    return [...publicRecords, ...privateRecords, ...historicalRecords];
  }

  async createSkyreaderFeedSubscription(input: CreateSkyreaderFeedSubscriptionInput): Promise<{ uri: string; cid: string }> {
    if (this.oauthSession.did !== this.did) throw new Error("The subscription does not belong to this account.");
    assertShareableFeedUrl(input.feedUrl);
    if (input.siteUrl) assertShareableFeedUrl(input.siteUrl);
    if (input.customIconUrl) assertShareableFeedUrl(input.customIconUrl);
    const record = skyreaderFeedSubscriptionRecord(input);
    const rkey = TID.nextStr();
    if (input.destination !== "public") return new SkyreaderSubscriptionSpace(this.oauthSession).write("create", rkey, record);
    const response = await this.agent.api.com.atproto.repo.createRecord({
      repo: this.did, collection: COLLECTION_SKYREADER_FEED_SUBSCRIPTION, rkey, record: record as unknown as Record<string, unknown>,
    });
    return { uri: response.data.uri, cid: response.data.cid };
  }

  async deleteSkyreaderFeedSubscription(uri: string): Promise<void> {
    const {source, rkey} = this.skyreaderSource(uri);
    const collection = COLLECTION_SKYREADER_FEED_SUBSCRIPTION;
    if (source === "private") return new SkyreaderSubscriptionSpace(this.oauthSession).delete(rkey);
    if (source === "historical") return new SkyreaderSubscriptionSpace(this.oauthSession, HISTORICAL_SUBSCRIPTION_SPACE).delete(rkey);
    await this.agent.api.com.atproto.repo.deleteRecord({repo: this.did, collection, rkey});
  }

  async updateSkyreaderFeedSubscription(params: {
    uri: string;
    category?: string | null;
    customIconUrl?: string | null;
    siteUrl?: string | null;
  }): Promise<{ uri: string; cid: string }> {
    const {source, rkey} = this.skyreaderSource(params.uri);
    const collection = COLLECTION_SKYREADER_FEED_SUBSCRIPTION;
    const privateStore = source === "public" ? null : new SkyreaderSubscriptionSpace(
      this.oauthSession, source === "historical" ? HISTORICAL_SUBSCRIPTION_SPACE : undefined
    );
    const current = privateStore ? await privateStore.get(rkey)
      : (await this.agent.api.com.atproto.repo.getRecord({repo: this.did, collection, rkey})).data;
    if (!current || current.uri !== params.uri) throw new Error("Could not find this subscription.");
    const prev = current.value as unknown as SkyreaderFeedSubscriptionRecord;
    if (prev.feedUrl) assertShareableFeedUrl(prev.feedUrl);
    const now = new Date().toISOString();

    const record: Record<string, unknown> = {
      ...(prev as unknown as Record<string, unknown>),
      $type: COLLECTION_SKYREADER_FEED_SUBSCRIPTION,
      updatedAt: now,
    };

    if (params.category !== undefined) {
      const category = params.category?.trim();
      if (category) record.category = category;
      else delete record.category;
    }

    if (params.customIconUrl !== undefined) {
      const t = params.customIconUrl?.trim();
      if (!t) delete record.customIconUrl;
      else record.customIconUrl = t;
    }

    if (params.siteUrl !== undefined) {
      const t = params.siteUrl?.trim();
      if (!t) delete record.siteUrl;
      else record.siteUrl = t;
    }

    for (const url of [record.siteUrl, record.customIconUrl]) {
      if (typeof url === "string" && url) assertShareableFeedUrl(url);
    }
    if (privateStore) return privateStore.write("update", rkey, record);
    const updated = await this.agent.api.com.atproto.repo.putRecord({
      repo: this.did, collection, rkey, record, swapRecord: current.cid,
    });
    return { uri: updated.data.uri, cid: updated.data.cid };
  }

  async upsertPublicationPrefs(
    publicationId: string,
    updates: Partial<Pick<PublicationPrefsRecord, "sortOrder" | "hidden">> & {
      folderId?: string | null;
    },
    existingRkey?: string
  ): Promise<{ uri: string; cid: string }> {
    let prev: PublicationPrefsRecord | null = null;
    if (existingRkey) {
      const current = await this.records.getRecord({
        repo: this.did,
        collection: COLLECTION_PUB_PREFS,
        rkey: existingRkey,
      });
      prev = current.data.value as unknown as PublicationPrefsRecord;
    }

    const sortOrder =
      updates.sortOrder !== undefined
        ? updates.sortOrder
        : (prev?.sortOrder ?? 0);

    let folderId: string | undefined;
    if ("folderId" in updates) {
      folderId = updates.folderId === null ? undefined : updates.folderId;
    } else {
      folderId = prev?.folderId;
    }

    const record: PublicationPrefsRecord = {
      $type: COLLECTION_PUB_PREFS,
      publicationId,
      sortOrder,
      hidden: updates.hidden ?? prev?.hidden ?? false,
      createdAt: prev?.createdAt ?? new Date().toISOString(),
      ...(folderId !== undefined ? { folderId } : {}),
    };

    if (!existingRkey) {
      const created = await this.records.createRecord({
        repo: this.did,
        collection: COLLECTION_PUB_PREFS,
        record: record as unknown as Record<string, unknown>,
      });
      return { uri: created.data.uri, cid: created.data.cid };
    }

    const updated = await this.records.putRecord({
      repo: this.did,
      collection: COLLECTION_PUB_PREFS,
      rkey: existingRkey,
      record: record as unknown as Record<string, unknown>,
    });

    return { uri: updated.data.uri, cid: updated.data.cid };
  }

  async deletePublicationPrefs(rkey: string): Promise<void> {
    await this.records.deleteRecord({
      repo: this.did,
      collection: COLLECTION_PUB_PREFS,
      rkey,
    });
  }

  // ── Account preferences ───────────────────────────────────────────────────

  async getPreferences(): Promise<RepoRecord<PreferencesRecord> | null> {
    this.assertStandardReaderViewer();
    const personal = await personalSpaceClient(this.oauthSession).getPreferencesIfSupported<PreferencesRecord>(COLLECTION_PREFERENCES, PREFERENCES_RKEY);
    this.assertStandardReaderViewer();
    if (personal !== undefined) return personal;
    try {
      const response = await this.records.getRecord({
        repo: this.did,
        collection: COLLECTION_PREFERENCES,
        rkey: PREFERENCES_RKEY,
      });
      return response.data as unknown as RepoRecord<PreferencesRecord>;
    } catch (error) {
      if ((error as { error?: string }).error === "RecordNotFound") return null;
      throw error;
    }
  }

  async upsertPreferences(
    updates: PreferencesUpdates,
    existing: RepoRecord<PreferencesRecord> | null | undefined = undefined
  ): Promise<RepoRecord<PreferencesRecord>> {
    return withPreferenceWriteLock(this.did, async () => {
      // A Gateway miss or stale read is represented as `null`; confirm directly with
      // the authoritative PDS before deciding whether this is a create or an update.
      const authoritative = await this.getPreferences();
      const current = authoritative ?? existing ?? null;
      const prev = current?.value ?? null;
      const now = new Date().toISOString();
      const record = mergePreferencesRecord(updates, prev, now);
      const personal = await personalSpaceClient(this.oauthSession).putRecord(COLLECTION_PREFERENCES, PREFERENCES_RKEY, record);
      this.assertStandardReaderViewer();
      if (personal) return personal;

      // A cached private singleton must never supply reading history to a public write.
      delete record.feedPositions;
      delete record.verification;
      delete record.sidebarExpandedKeys;
      delete record.socialSettings;
      delete record.savedFeedPosts;
      delete record.socialTerminology;
      const updated = current
        ? await this.records.putRecord({
            repo: this.did,
            collection: COLLECTION_PREFERENCES,
            rkey: PREFERENCES_RKEY,
            record: record as unknown as Record<string, unknown>,
          })
        : await this.records.createRecord({
            repo: this.did,
            collection: COLLECTION_PREFERENCES,
            rkey: PREFERENCES_RKEY,
            record: record as unknown as Record<string, unknown>,
          });

      return { uri: updated.data.uri, cid: updated.data.cid, value: record };
    });
  }

  // ── L@tr read-later (`link.latr.saved.*`) ─────────────────────────────────

  async listLatrSavedExternals(signal?: AbortSignal): Promise<RepoRecord<LatrSavedExternalRecord>[]> {
    const byRkey = new Map<string, RepoRecord<LatrSavedExternalRecord>>();
    for (const collection of LATR_SAVED_EXTERNAL_COLLECTIONS) {
      for (const record of await listRepoRecords<LatrSavedExternalRecord>(
        this.agent,
        this.did,
        collection,
        signal
      )) {
        byRkey.set(rkeyFromURI(record.uri), record);
      }
    }
    return [...byRkey.values()];
  }

  async listLatrSavedItems(signal?: AbortSignal): Promise<RepoRecord<LatrSavedItemRecord>[]> {
    const byRkey = new Map<string, RepoRecord<LatrSavedItemRecord>>();
    for (const collection of LATR_SAVED_ITEM_COLLECTIONS) {
      for (const record of await listRepoRecords<LatrSavedItemRecord>(
        this.agent,
        this.did,
        collection,
        signal
      )) {
        byRkey.set(rkeyFromURI(record.uri), record);
      }
    }
    return [...byRkey.values()];
  }

  /**
   * Idempotent HTTPS read-later slot (deterministic repo keys aligned with latr-link):
   * upserts `link.latr.saved.external` plus a `link.latr.saved.item` pointing at its AT URI.
   */
  async saveHttpsReadLater(
    displayUrlHttps: string,
    options?: { title?: string; excerpt?: string }
  ): Promise<{ externalUri: string; itemUri: string }> {
    const normalizedUrl = normalizeLatrHttpsUrl(displayUrlHttps);
    if (!normalizedUrl) {
      throw new Error("Cannot save — URL must be a non-empty HTTPS (or HTTP) location");
    }

    const urlAsSaved = normalizeHttpUrlToHttps(displayUrlHttps.trim());

    const externalRkey =
      await latrExternalRkeyFromNormalizedUrl(normalizedUrl);

    let prevExternal: LatrSavedExternalRecord | null = null;
    try {
      const current = await this.records.getRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_EXTERNAL,
        rkey: externalRkey,
      });
      prevExternal = current.data.value as unknown as LatrSavedExternalRecord;
    } catch {
      const legacyRkey = await legacyIOSLatrExternalRkey(normalizedUrl);
      if (legacyRkey !== externalRkey) {
        try {
          const legacy = await this.records.getRecord({
            repo: this.did,
            collection: COLLECTION_LATR_SAVED_EXTERNAL,
            rkey: legacyRkey,
          });
          prevExternal = legacy.data.value as unknown as LatrSavedExternalRecord;
        } catch {
          prevExternal = null;
        }
      } else {
        prevExternal = null;
      }
    }

    const titleNext =
      options?.title?.trim() || prevExternal?.title?.trim() || undefined;
    const excerptNext =
      options?.excerpt?.trim() || prevExternal?.excerpt?.trim() || undefined;

    const externalRecord: LatrSavedExternalRecord = {
      $type: COLLECTION_LATR_SAVED_EXTERNAL,
      url: urlAsSaved,
      normalizedUrl,
      fingerprint: await latrFingerprintFromNormalizedUrl(normalizedUrl),
      createdAt: prevExternal?.createdAt ?? new Date().toISOString(),
      ...(titleNext ? { title: titleNext } : {}),
      ...(excerptNext ? { excerpt: excerptNext } : {}),
      ...(prevExternal?.site ? { site: prevExternal.site } : {}),
      ...(prevExternal?.image ? { image: prevExternal.image } : {}),
      ...(prevExternal?.language ? { language: prevExternal.language } : {}),
      ...(prevExternal?.publishedAt ? { publishedAt: prevExternal.publishedAt } : {}),
      ...(prevExternal?.author ? { author: prevExternal.author } : {}),
    };

    await this.records.putRecord({
      repo: this.did,
      collection: COLLECTION_LATR_SAVED_EXTERNAL,
      rkey: externalRkey,
      record: externalRecord as unknown as Record<string, unknown>,
    });

    const legacyExternalRkey = await legacyIOSLatrExternalRkey(normalizedUrl);
    if (legacyExternalRkey !== externalRkey) {
      try {
        await this.records.deleteRecord({
          repo: this.did,
          collection: COLLECTION_LATR_SAVED_EXTERNAL,
          rkey: legacyExternalRkey,
        });
      } catch {
        /* legacy record may already be absent */
      }
    }

    const externalUri =
      `at://${this.did}/${COLLECTION_LATR_SAVED_EXTERNAL}/${externalRkey}`;

    const itemRkey =
      await latrItemRkeyFromSubjectUri(externalUri);

    let prevItem: LatrSavedItemRecord | null = null;
    try {
      const currentItem = await this.records.getRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_ITEM,
        rkey: itemRkey,
      });
      prevItem = currentItem.data.value as unknown as LatrSavedItemRecord;
    } catch {
      prevItem = null;
    }

    const savedAtNow = new Date().toISOString();

    const itemRecord: LatrSavedItemRecord = {
      $type: COLLECTION_LATR_SAVED_ITEM,
      subjectUri: externalUri,
      savedAt: savedAtNow,
      ...(prevItem?.state !== undefined ? { state: prevItem.state } : {}),
      ...(prevItem?.tags ? { tags: prevItem.tags } : {}),
      ...(prevItem?.note ? { note: prevItem.note } : {}),
      ...(prevItem?.lastOpenedAt
        ? { lastOpenedAt: prevItem.lastOpenedAt }
        : {}),
    };

    await this.records.putRecord({
      repo: this.did,
      collection: COLLECTION_LATR_SAVED_ITEM,
      rkey: itemRkey,
      record: itemRecord as unknown as Record<string, unknown>,
    });

    const itemUri = `at://${this.did}/${COLLECTION_LATR_SAVED_ITEM}/${itemRkey}`;

    return { externalUri, itemUri };
  }

  /**
   * Remove a queued HTTPS save (both item + external wrappers) using normalized URL semantics.
   */
  async deleteHttpsReadLater(normalizedUrl: string): Promise<void> {
    const n = normalizeLatrHttpsUrl(normalizedUrl.trim());
    if (!n) {
      throw new Error("Cannot delete — normalized URL missing");
    }
    const externalRkey = await latrExternalRkeyFromNormalizedUrl(n);
    const externalUri =
      `at://${this.did}/${COLLECTION_LATR_SAVED_EXTERNAL}/${externalRkey}`;
    const itemRkey = await latrItemRkeyFromSubjectUri(externalUri);

    try {
      await this.records.deleteRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_ITEM,
        rkey: itemRkey,
      });
    } catch {
      /* best-effort: record may already be absent */
    }

    try {
      await this.records.deleteRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_EXTERNAL,
        rkey: externalRkey,
      });
    } catch {
      /* best-effort */
    }
  }

  async archiveHttpsReadLater(normalizedUrl: string): Promise<void> {
    const n = normalizeLatrHttpsUrl(normalizedUrl.trim());
    if (!n) {
      throw new Error("Cannot archive — normalized URL missing");
    }
    const externalRkey = await latrExternalRkeyFromNormalizedUrl(n);
    const externalUri =
      `at://${this.did}/${COLLECTION_LATR_SAVED_EXTERNAL}/${externalRkey}`;
    const itemRkey = await latrItemRkeyFromSubjectUri(externalUri);
    await this.setLatrSaveItemState(itemRkey, "archived");
  }

  /** Delete a saved item by deterministic item rkey (external or native). */
  async deleteLatrSaveItem(itemRkey: string): Promise<void> {
    let prevItem: LatrSavedItemRecord | null = null;
    try {
      const currentItem = await this.records.getRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_ITEM,
        rkey: itemRkey,
      });
      prevItem = currentItem.data.value as unknown as LatrSavedItemRecord;
    } catch {
      prevItem = null;
    }

    try {
      await this.records.deleteRecord({
        repo: this.did,
        collection: COLLECTION_LATR_SAVED_ITEM,
        rkey: itemRkey,
      });
    } catch {
      /* best-effort: record may already be absent */
    }

    if (!prevItem) return;

    const externalSubject = parseLatrExternalSubject(prevItem.subjectUri);
    if (!externalSubject) return;

    try {
      await this.records.deleteRecord({
        repo: this.did,
        collection: externalSubject.collection,
        rkey: externalSubject.externalRkey,
      });
    } catch {
      /* best-effort */
    }
  }

  async setLatrSaveItemState(
    itemRkey: string,
    state: "archived" | "unread"
  ): Promise<void> {
    const currentItem = await this.records.getRecord({
      repo: this.did,
      collection: COLLECTION_LATR_SAVED_ITEM,
      rkey: itemRkey,
    });
    const prevItem = currentItem.data.value as unknown as LatrSavedItemRecord;

    const itemRecord: LatrSavedItemRecord = {
      $type: COLLECTION_LATR_SAVED_ITEM,
      subjectUri: prevItem.subjectUri,
      savedAt: prevItem.savedAt,
      state,
      ...(prevItem.tags ? { tags: prevItem.tags } : {}),
      ...(prevItem.note ? { note: prevItem.note } : {}),
      ...(prevItem.lastOpenedAt ? { lastOpenedAt: prevItem.lastOpenedAt } : {}),
      ...(prevItem.linkedWebUrl ? { linkedWebUrl: prevItem.linkedWebUrl } : {}),
      ...(prevItem.previewTitle ? { previewTitle: prevItem.previewTitle } : {}),
      ...(prevItem.previewExcerpt ? { previewExcerpt: prevItem.previewExcerpt } : {}),
      ...(prevItem.previewSite ? { previewSite: prevItem.previewSite } : {}),
      ...(prevItem.previewImage ? { previewImage: prevItem.previewImage } : {}),
      ...(prevItem.previewAuthor ? { previewAuthor: prevItem.previewAuthor } : {}),
    };

    await this.records.putRecord({
      repo: this.did,
      collection: COLLECTION_LATR_SAVED_ITEM,
      rkey: itemRkey,
      record: itemRecord as unknown as Record<string, unknown>,
    });
  }

  // ── Feed entry read state (unread sync) ─────────────────────────────────────

  /** Loads canonical bookmarks with gateway preview and archive metadata. */
  async listMergedLatrSaves(
    options: { state?: LatrSaveListState; signal?: AbortSignal } = {}
  ): Promise<MergedLatrSave[]> {
    const { state = "active", signal } = options;

    signal?.throwIfAborted();
    const filtered = await new LatrBookmarksClient(this.oauthSession).listAll(state, undefined, signal);

    signal?.throwIfAborted();
    return Promise.all(
      filtered.map((row) =>
        resolveLatrSaveRowDisplay(this.oauthSession, row, {
          reconcileToPds: false,
        })
      )
    );
  }

  /** @deprecated Use listMergedLatrSaves. */
  async listMergedLatrHttpsSaves(): Promise<MergedLatrSave[]> {
    return this.listMergedLatrSaves();
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Extracts the rkey from an at-uri.
 * at://did:plc:xxx/app.thesocialwire.folder/rkey → "rkey"
 */
export function rkeyFromURI(uri: string): string {
  return uri.split("/").pop() ?? uri;
}
