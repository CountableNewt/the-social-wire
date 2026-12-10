import { SKYREADER_SPACE_SCOPE } from "./skyreaderSubscriptionScope";
import { MIGRATION_SPACE_SCOPE, SPACES_MIGRATION_REPO_SCOPES } from "./spaceMigrationOAuthScopes";
import { PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE } from "@/lib/standardReaderList";
import { LATR_REPO_OAUTH_SCOPES } from "@/lib/latrCollections";
import {
  USER_INPUT_BLOB_OAUTH_SCOPE,
  USER_INPUT_OAUTH_SCOPE,
  USER_INPUT_UPVOTE_OAUTH_SCOPE,
} from "@/lib/userInputFeedback";

/**
 * Space-separated ATProto OAuth scopes. Must stay in sync with
 * `public/client-metadata.json` (`scope`) for API parity tests: authorization
 * servers reject undeclared scopes.
 *
 * `atproto` is required by the ATProto OAuth profile. Use published permission
 * sets only when they grant no extra powers; retain explicit collection/action
 * and RPC grants when a bundle would broaden access.
 *
 * Migration requests delete-only access to retired public source collections.
 * Read-only access does not require repo grants.
 *
 * L@tr uses community bookmarks plus `link.latr.bookmarks.metadata`; legacy
 * wrapper collections retain delete-only grants for one-time migration.
 *
 * New sign-ins request this complete supported permission catalog upfront.
 * Additional grants require provider consent; token refresh cannot widen scopes.
 */
export const SOCIAL_WIRE_REPO_SCOPES = [
  "repo:app.thesocialwire.folder?action=create&action=update&action=delete",
  "repo:app.thesocialwire.publicationPrefs?action=create&action=update&action=delete",
  "repo:app.thesocialwire.preferences?action=create&action=update&action=delete",
  "repo:app.thesocialwire.liveEvent?action=create&action=update",
] as const;

/** Article drafts stay private; these permissions publish finished native records. */
export const ARTICLE_PUBLISHING_SCOPES = [
  "repo:site.standard.document?action=create&action=update&action=delete",
  "repo:app.offprint.document.article?action=create&action=update&action=delete",
  "repo:blog.pckt.document?action=create&action=update",
  "blob:text/markdown",
  "blob:application/json",
] as const;

/** Streamplace writes go directly to the viewer PDS; keys contain only public material. */
export const STREAMPLACE_REPO_SCOPES = [
  "repo:place.stream.key?action=create",
  "repo:place.stream.livestream?action=create&action=update",
  "repo:place.stream.chat.message?action=create",
] as const;

/** Use exact record permissions rather than broader published Bluesky bundles. */
export const BLUESKY_SOCIAL_REPO_SCOPES = [
  "repo:app.bsky.actor.profile?action=create&action=update",
  "repo:app.bsky.feed.post?action=create&action=delete",
  "repo:app.bsky.graph.list?action=create&action=update&action=delete",
  "repo:app.bsky.graph.listitem?action=create&action=delete",
  "repo:app.bsky.feed.like?action=create&action=delete",
  "repo:app.bsky.feed.repost?action=create&action=delete",
  "repo:app.bsky.graph.block?action=create&action=delete",
  "repo:app.bsky.graph.follow?action=create&action=delete",
] as const;

/** Atmo event RSVPs written from post embeds; one record per event, replaced or removed. */
export const CALENDAR_RSVP_REPO_SCOPES = [
  "repo:community.lexicon.calendar.rsvp?action=create&action=update&action=delete",
] as const;

/** Native Bluesky drafts live in private AppView stash, never public repo records. */
export const BLUESKY_DRAFT_RPC_SCOPES = [
  "rpc:app.bsky.draft.createDraft?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.draft.getDrafts?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.draft.updateDraft?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.draft.deleteDraft?aud=did:web:api.bsky.app%23bsky_appview",
] as const;

/** Authenticated Social reads are routed through the viewer PDS AppView proxy. */
export const BLUESKY_SOCIAL_RPC_SCOPES = [
  "rpc:app.bsky.actor.getProfile?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.bookmark.getBookmarks?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.bookmark.createBookmark?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.bookmark.deleteBookmark?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.searchPosts?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.actor.searchActors?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.actor.getSuggestions?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.notification.listNotifications?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.notification.getUnreadCount?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.notification.updateSeen?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getLists?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.actor.putPreferences?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getSuggestedFeeds?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.unspecced.getPopularFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",

  "rpc:app.bsky.feed.getPostThread?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getQuotes?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getAuthorFeed?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getActorLikes?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getFeed?aud=did:web:api.bsky.app%23bsky_appview",
  // PDS getFeed delegates to the generator and separately authorizes its skeleton RPC.
  "rpc:app.bsky.feed.getFeedSkeleton?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.getListFeed?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.labeler.getServices?aud=did:web:api.bsky.app%23bsky_appview",
  // Native Social (Quill views): pinned-feed metadata, feed search, follows for event
  // attendee context, profile starter packs, and Explore trends.
  "rpc:app.bsky.feed.getFeedGenerator?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.feed.searchFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getFollows?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getActorStarterPacks?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.unspecced.getTrends?aud=did:web:api.bsky.app%23bsky_appview",
] as const;

export const BLUESKY_CHAT_RPC_SCOPES = [
  "rpc:chat.bsky.convo.listConvos?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.getMessages?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.getConvoForMembers?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.sendMessage?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.addReaction?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.removeReaction?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.updateRead?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.deleteMessageForSelf?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.muteConvo?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.unmuteConvo?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.acceptConvo?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.leaveConvo?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:chat.bsky.convo.getConvo?aud=did:web:api.bsky.chat%23bsky_chat",
  "rpc:com.atproto.moderation.createReport?aud=did:plc:ar7c4by46qjdydhdevvrndac%23atproto_labeler",
] as const;

/** Viewer moderation reads used to apply Bluesky blocks, mutes and labels. */
export const BLUESKY_MODERATION_RPC_SCOPES = [
  "rpc:app.bsky.actor.getPreferences?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getBlocks?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getMutes?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getListMutes?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getListBlocks?aud=did:web:api.bsky.app%23bsky_appview",
  "rpc:app.bsky.graph.getList?aud=did:web:api.bsky.app%23bsky_appview",
] as const;

export const STANDARD_SITE_SOCIAL_PERMISSION_SCOPE =
  "include:site.standard.authSocial";

export const SKYREADER_REPO_SCOPES = [
  "repo:app.skyreader.feed.subscription?action=create&action=update&action=delete",
] as const;

export const STANDARD_SITE_SUBSCRIPTION_SCOPE =
  "repo:site.standard.graph.subscription?action=create&action=delete";

/** Direct viewer-PDS writes used by the Semble Read Later provider. */
export const SEMBLE_REPO_OAUTH_SCOPES = [
  "repo:network.cosmik.card?action=create&action=update",
  "repo:network.cosmik.collectionLink?action=create&action=delete",
  "repo:network.cosmik.collectionLinkRemoval?action=create",
  "repo:network.cosmik.connection?action=create&action=update&action=delete",
] as const;

export const PDS_READ_STATE_REPO_SCOPES = [
  "repo:app.thesocialwire.readState?action=create&action=update&action=delete",
  "repo:app.thesocialwire.readStateChunk?action=create&action=update&action=delete",
] as const;

/** Video service delegates blob upload back to the dynamically discovered viewer PDS. */
export const BLUESKY_VIDEO_SCOPES = [
  "blob:video/mp4",
  "rpc:com.atproto.repo.uploadBlob?aud=*",
  // OAuth RPC audiences require a service fragment; the video JWT audience
  // is a bare DID. Grant only this method, and keep requests video-service-bound.
  "rpc:app.bsky.video.getUploadLimits?aud=*",
] as const;

/** Podcast listener state lives in the personal Space; published clips are public records with an audio blob. */
export const PODCAST_SPACE_COLLECTIONS = ["app.thesocialwire.podcast.subscription", "app.thesocialwire.podcast.progress", "app.thesocialwire.podcast.settings"] as const;
export const PODCAST_OAUTH_SCOPES = [
  `space:app.thesocialwire.personal?${PODCAST_SPACE_COLLECTIONS.map(collection => "collection=" + collection).join("&")}`,
  "repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete",
  "blob:audio/*",
] as const;

export const AT_PROTO_OAUTH_SCOPES = [
  ...PDS_READ_STATE_REPO_SCOPES,
  PERSONAL_SPACE_SCOPE,
  SCHEDULE_SPACE_SCOPE,
  MIGRATION_SPACE_SCOPE,
  "atproto",
  ...SPACES_MIGRATION_REPO_SCOPES,
  ...SOCIAL_WIRE_REPO_SCOPES,
  ...ARTICLE_PUBLISHING_SCOPES,
  ...STREAMPLACE_REPO_SCOPES,
  ...BLUESKY_SOCIAL_RPC_SCOPES,
  ...BLUESKY_DRAFT_RPC_SCOPES,
  ...BLUESKY_CHAT_RPC_SCOPES,
  ...BLUESKY_MODERATION_RPC_SCOPES,
  ...BLUESKY_SOCIAL_REPO_SCOPES,
  ...CALENDAR_RSVP_REPO_SCOPES,
  ...LATR_REPO_OAUTH_SCOPES,
  ...SEMBLE_REPO_OAUTH_SCOPES,
  STANDARD_SITE_SOCIAL_PERMISSION_SCOPE,
  ...SKYREADER_REPO_SCOPES,
  SKYREADER_SPACE_SCOPE,
  STANDARD_SITE_SUBSCRIPTION_SCOPE,
  STANDARD_READER_LIST_SAVE_SCOPE,
  STANDARD_READER_LIST_WRITE_SCOPE,
  USER_INPUT_OAUTH_SCOPE,
  USER_INPUT_UPVOTE_OAUTH_SCOPE,
  USER_INPUT_BLOB_OAUTH_SCOPE,
  ...BLUESKY_VIDEO_SCOPES,
  ...PODCAST_OAUTH_SCOPES,
].join(" ");

// Exact pre-Spaces literals remain declared when an existing grant is upgraded.
export const LEGACY_READER_OAUTH_SCOPES = [
  "repo:app.thesocialwire.readState?action=create&action=update",
  "repo:app.thesocialwire.preferences?action=create&action=update",
] as const;

// Frozen exact literals from published Web metadata, May–November 2026.
// First-publication commit/date evidence lives in historicalWebOAuthScopes.json.
// Declaration only: upgrades retain existing literals; new requests omit them.
export const HISTORICAL_WEB_OAUTH_SCOPES = [
  "repo:com.thesocialwire.folder?action=create&action=update&action=delete",
  "repo:com.thesocialwire.publicationPrefs?action=create&action=update&action=delete",
  "repo:com.thesocialwire.preferences?action=create&action=update&action=delete",
  "repo:com.latr.saved.external?action=create&action=update&action=delete",
  "repo:com.latr.saved.item?action=create&action=update&action=delete",
  "repo:site.standard.graph.subscription?action=create&action=update&action=delete",
  "repo:com.thesocialwire.entryReadState?action=create&action=update&action=delete",
  "repo:app.thesocialwire.entryReadState?action=create&action=update&action=delete",
  "repo:link.latr.saved.external?action=create&action=update&action=delete",
  "repo:link.latr.saved.item?action=create&action=update&action=delete",
  "repo:app.bsky.feed.post?action=create&action=delete",
  "repo:site.standard.graph.recommend?action=create&action=delete",
  "include:app.bsky.authCreatePosts?aud=did:web:api.bsky.app%23bsky_appview",
  "include:app.bsky.authDeleteContent?aud=did:web:api.bsky.app%23bsky_appview",
  "repo:app.bsky.feed.like?action=create",
  "repo:app.bsky.feed.repost?action=create",
  "include:app.userinput.authFull",
  "blob:*/*",
  "repo:link.latr.bookmarks.metadata?action=create&action=update&action=delete",
  "repo:app.thesocialwire.wireFeedback?action=create&action=update&action=delete",
  "repo:network.cosmik.card?action=create&action=update&action=delete",
  "repo:network.cosmik.collection?action=create&action=update&action=delete",
  "repo:network.cosmik.collectionLink?action=create&action=update&action=delete",
  "repo:network.cosmik.collectionLinkRemoval?action=create&action=update&action=delete",
  "repo:app.thesocialwire.finance.selection?action=create&action=update&action=delete",
  "repo:app.thesocialwire.sports.selection?action=create&action=update&action=delete",
  "repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete",
  "repo:site.standard.document?action=create&action=update",
  "repo:app.offprint.document.article?action=create&action=update",
  "repo:site.standard.document?action=create",
  "repo:app.offprint.document.article?action=create",
  "repo:blog.pckt.document?action=create",
  "rpc:app.bsky.video.getUploadLimits?aud=did:web:video.bsky.app",
] as const;

// Preserve scopes from the previous published Web request for existing sessions.
// These are declarations only; initial sign-in and feature defaults omit them.
export const LEGACY_WEB_OAUTH_SCOPES = [
  "repo:app.bsky.feed.post?action=create",
  ...LEGACY_READER_OAUTH_SCOPES,
  ...HISTORICAL_WEB_OAUTH_SCOPES,
  "repo:app.bsky.graph.follow?action=create",
  "repo:network.cosmik.connection?action=create&action=update",
  "rpc:at.skej.actor.getSession?aud=did:web:api.skej.at%23skej_scheduler",
  "rpc:at.skej.schedule.create?aud=did:web:api.skej.at%23skej_scheduler",
  "rpc:at.skej.schedule.list?aud=did:web:api.skej.at%23skej_scheduler",
  "rpc:at.skej.schedule.update?aud=did:web:api.skej.at%23skej_scheduler",
  "rpc:at.skej.schedule.cancel?aud=did:web:api.skej.at%23skej_scheduler",
].filter(scope => !AT_PROTO_OAUTH_SCOPES.split(" ").includes(scope));

export const AT_PROTO_OAUTH_METADATA_SCOPES = [
  AT_PROTO_OAUTH_SCOPES,
  ...LEGACY_WEB_OAUTH_SCOPES,
].join(" ");
