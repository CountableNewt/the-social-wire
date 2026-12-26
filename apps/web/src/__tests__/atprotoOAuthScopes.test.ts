import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAtprotoOauthScope, ScopePermissions } from "@atproto/oauth-scopes";
import {
  AT_PROTO_OAUTH_SCOPES,
  AT_PROTO_OAUTH_METADATA_SCOPES,
  LEGACY_WEB_OAUTH_SCOPES,
  LEGACY_READER_OAUTH_SCOPES,
  LEGACY_APPVIEW_BOUND_RPC_SCOPES,
  HISTORICAL_WEB_OAUTH_SCOPES,
  BLUESKY_DRAFT_RPC_SCOPES,
  BLUESKY_VIDEO_SCOPES,
  ARTICLE_PUBLISHING_SCOPES,
  BLUESKY_SOCIAL_REPO_SCOPES,
  BLUESKY_SOCIAL_RPC_SCOPES,
  BLUESKY_CHAT_RPC_SCOPES,
  SKYREADER_REPO_SCOPES,
  SOCIAL_WIRE_REPO_SCOPES,
  STREAMPLACE_REPO_SCOPES,
  SEMBLE_REPO_OAUTH_SCOPES,
  STANDARD_SITE_SOCIAL_PERMISSION_SCOPE,
  BLUESKY_MODERATION_RPC_SCOPES,
  BLUESKY_MUTE_RPC_SCOPES,
} from "@/lib/atprotoOAuthScopes";
import {
  USER_INPUT_BLOB_OAUTH_SCOPE,
  USER_INPUT_OAUTH_SCOPE,
} from "@/lib/userInputFeedback";
import { STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE } from "@/lib/standardReaderList";
import { fullOAuthPermissionUpgradeScope, READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";

describe("atprotoOAuthScopes", () => {
  it("keeps the published create-only follow literal while new requests use create-and-delete", () => {
    const oldFollow = "repo:app.bsky.graph.follow?action=create";
    const currentFollow = `${oldFollow}&action=delete`;
    expect(AT_PROTO_OAUTH_METADATA_SCOPES.split(" ")).toContain(oldFollow);
    expect(AT_PROTO_OAUTH_METADATA_SCOPES.split(" ")).toContain(currentFollow);
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).not.toContain(oldFollow);
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(currentFollow);
    const upgraded = fullOAuthPermissionUpgradeScope(`atproto ${oldFollow}`).split(" ");
    expect(upgraded).toContain(oldFollow);
    expect(upgraded).toContain(currentFollow);
  });

  it("retains previous Web grants for upgrades without requesting retired scheduling permissions by default", () => {
    for (const scope of LEGACY_WEB_OAUTH_SCOPES) {
      expect(AT_PROTO_OAUTH_METADATA_SCOPES.split(" ")).toContain(scope);
      expect(AT_PROTO_OAUTH_SCOPES.split(" ")).not.toContain(scope);
      expect(READER_OAUTH_SCOPES.split(" ")).not.toContain(scope);
    }
    expect(LEGACY_WEB_OAUTH_SCOPES.filter(scope => scope.startsWith("rpc:at.skej."))).toHaveLength(5);
  });
  it("permits profile creation and editing without profile deletion", () => {
    const scopes = AT_PROTO_OAUTH_SCOPES.split(" ");
    expect(scopes.filter(scope => scope.startsWith("repo:app.bsky.actor.profile?"))).toEqual(["repo:app.bsky.actor.profile?action=create&action=update"]);
    const permissions = new ScopePermissions(scopes.filter(isAtprotoOauthScope));
    expect(permissions.allowsRepo({ collection: "app.bsky.actor.profile", action: "create" })).toBe(true);
    expect(permissions.allowsRepo({ collection: "app.bsky.actor.profile", action: "update" })).toBe(true);
    expect(permissions.allowsRepo({ collection: "app.bsky.actor.profile", action: "delete" })).toBe(false);
  });
  it("grants exactly four private draft RPCs at the AppView audience", () => {
    const expected = ["createDraft", "getDrafts", "updateDraft", "deleteDraft"].map(method => `rpc:app.bsky.draft.${method}?aud=did:web:api.bsky.app%23bsky_appview`);
    expect([...BLUESKY_DRAFT_RPC_SCOPES] as string[]).toEqual(expected);
    const scopes = AT_PROTO_OAUTH_SCOPES.split(" ");
    expect(scopes.filter(scope => scope.includes("app.bsky.draft"))).toEqual(expected);
    const permissions = new ScopePermissions(scopes.filter(isAtprotoOauthScope));
    for (const method of ["createDraft", "getDrafts", "updateDraft", "deleteDraft"]) {
      expect(permissions.allowsRpc({ aud: "did:web:api.bsky.app#bsky_appview", lxm: `app.bsky.draft.${method}` })).toBe(true);
      expect(permissions.allowsRpc({ aud: "did:web:other.example#bsky_appview", lxm: `app.bsky.draft.${method}` })).toBe(false);
    }
    expect(scopes.some(scope => scope.startsWith("repo:app.bsky.draft"))).toBe(false);
  });
  it("retains video permissions through provider validation and authorizes only the quota method", () => {
    const granted = AT_PROTO_OAUTH_SCOPES.split(" ").filter(isAtprotoOauthScope);
    for (const scope of BLUESKY_VIDEO_SCOPES) expect(granted).toContain(scope);
    const permissions = new ScopePermissions(granted);
    expect(permissions.allowsRpc({ aud: "did:web:video.bsky.app", lxm: "app.bsky.video.getUploadLimits" })).toBe(true);
    expect(permissions.allowsRpc({ aud: "did:web:video.bsky.app", lxm: "app.bsky.video.uploadVideo" })).toBe(false);
    const legacy = "rpc:app.bsky.video.getUploadLimits?aud=did:web:video.bsky.app";
    expect(isAtprotoOauthScope(legacy)).toBe(false);
    expect(new ScopePermissions([legacy].filter(isAtprotoOauthScope)).allowsRpc({ aud: "did:web:video.bsky.app", lxm: "app.bsky.video.getUploadLimits" })).toBe(false);
  });
  it("grants only MP4 upload and the exact video quota/PDS delegation methods", () => {
    expect(BLUESKY_VIDEO_SCOPES).toEqual(["blob:video/mp4", "rpc:com.atproto.repo.uploadBlob?aud=*", "rpc:app.bsky.video.getUploadLimits?aud=*"]);
    for (const scope of BLUESKY_VIDEO_SCOPES) expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(scope);
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("blob:video/*");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("rpc:*?");
  });
  it("adds only the direct PDS grants used by Livestream", () => {
    expect(STREAMPLACE_REPO_SCOPES).toEqual([
      "repo:place.stream.key?action=create",
      "repo:place.stream.livestream?action=create&action=update",
      "repo:place.stream.chat.message?action=create",
    ]);
    for (const scope of STREAMPLACE_REPO_SCOPES) expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(scope);
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("include:place.stream");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("rpc:place.stream");
  });
  it("grants only the chat reaction methods at the chat audience", () => {
    for (const method of ["addReaction", "removeReaction", "acceptConvo", "leaveConvo"]) {
      const scope = `rpc:chat.bsky.convo.${method}?aud=did:web:api.bsky.chat%23bsky_chat`;
      expect([...BLUESKY_CHAT_RPC_SCOPES] as string[]).toContain(scope);
      expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(scope);
    }
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain("rpc:com.atproto.moderation.createReport?aud=did:plc:ar7c4by46qjdydhdevvrndac%23atproto_labeler");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("include:chat.bsky.authFull");
  });
  it("grants viewer-aware Social reads across swappable AppViews without generic permissions", () => {
    for (const method of ["app.bsky.feed.getQuotes", "app.bsky.feed.getTimeline", "app.bsky.feed.getFeed", "app.bsky.feed.getFeedSkeleton", "app.bsky.feed.getFeedGenerators", "app.bsky.feed.getListFeed", "app.bsky.labeler.getServices"]) {
      const scope = `rpc:${method}?aud=*`;
      expect([...BLUESKY_SOCIAL_RPC_SCOPES] as string[]).toContain(scope);
      expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(scope);
    }
    const permissions = new ScopePermissions(AT_PROTO_OAUTH_SCOPES.split(" ").filter(isAtprotoOauthScope));
    expect(permissions.allowsRpc({ aud: "did:web:api.bsky.app#bsky_appview", lxm: "app.bsky.feed.getTimeline" })).toBe(true);
    expect(permissions.allowsRpc({ aud: "did:web:api.blacksky.community#bsky_appview", lxm: "app.bsky.feed.getTimeline" })).toBe(true);
  });
  it("matches public client-metadata.json scope string", () => {
    const metadataPath = join(
      import.meta.dir,
      "../../public/client-metadata.json"
    );
    const metadata = JSON.parse(readFileSync(metadataPath, "utf8")) as {
      scope: string;
    };
    expect(AT_PROTO_OAUTH_METADATA_SCOPES).toBe(metadata.scope);
  });

  it("includes required repo collections", () => {
    expect(AT_PROTO_OAUTH_SCOPES).toContain("atproto");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("app.thesocialwire.folder");
    const requested = AT_PROTO_OAUTH_SCOPES.split(" ");
    expect(requested).toContain("repo:app.thesocialwire.actor?action=create&action=update");
    for (const collection of ["app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState", "com.thesocialwire.preferences"]) {
      expect(requested.filter(scope => scope.startsWith(`repo:${collection}?`))).toEqual([`repo:${collection}?action=delete`]);
    }
    expect(AT_PROTO_OAUTH_SCOPES).toContain("repo:app.bsky.feed.post?action=create&action=delete");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("app.bsky.feed.like");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("app.bsky.feed.repost");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("link.latr.saved.external");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("com.latr.saved.external");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("app.skyreader.feed.subscription");
    expect(AT_PROTO_OAUTH_SCOPES).toContain("site.standard.authSocial");
    expect(AT_PROTO_OAUTH_SCOPES).toContain(USER_INPUT_OAUTH_SCOPE);
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(STANDARD_READER_LIST_SAVE_SCOPE);
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(STANDARD_READER_LIST_WRITE_SCOPE);
  });

  it("defines collection-level permissions by feature", () => {
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("transition:generic");
    expect(
      AT_PROTO_OAUTH_SCOPES.split(" ")
        .filter((scope) => scope !== "atproto")
        .every(
          (scope) =>
            scope.startsWith("repo:") ||
            scope.startsWith("include:") ||
            scope.startsWith("rpc:") ||
            scope.startsWith("blob:") || scope.startsWith("space:")
        )
    ).toBe(true);
    expect(SOCIAL_WIRE_REPO_SCOPES).toHaveLength(4);
    expect(SOCIAL_WIRE_REPO_SCOPES.filter(scope => scope.includes("liveEvent"))).toEqual(["repo:app.thesocialwire.liveEvent?action=create&action=update"]);
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain("repo:app.thesocialwire.preferences?action=create&action=update&action=delete");
    expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain("repo:app.thesocialwire.readState?action=create&action=update&action=delete");
    expect(AT_PROTO_OAUTH_SCOPES).not.toMatch(/wireFeedback|finance\.selection|sports\.selection/);
    expect(BLUESKY_SOCIAL_REPO_SCOPES).toEqual([
      "repo:app.bsky.actor.profile?action=create&action=update",
      "repo:app.bsky.feed.post?action=create&action=delete",
      "repo:app.bsky.graph.list?action=create&action=update&action=delete",
      "repo:app.bsky.graph.listitem?action=create&action=delete",
      "repo:app.bsky.feed.like?action=create&action=delete",
      "repo:app.bsky.feed.repost?action=create&action=delete",
      "repo:app.bsky.graph.block?action=create&action=delete",
      "repo:app.bsky.graph.follow?action=create&action=delete",
    ]);
    expect(ARTICLE_PUBLISHING_SCOPES).toEqual([
      "repo:site.standard.document?action=create&action=update&action=delete",
      "repo:app.offprint.document.article?action=create&action=update&action=delete",
      "repo:blog.pckt.document?action=create&action=update",
      "blob:text/markdown",
      "blob:application/json",
    ]);
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("include:app.bsky.authCreatePosts");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("include:app.bsky.authDeleteContent");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("blob:*/*");
    expect(STANDARD_SITE_SOCIAL_PERMISSION_SCOPE).toBe(
      "include:site.standard.authSocial"
    );
    expect(AT_PROTO_OAUTH_SCOPES.split(" ").filter(scope => scope.startsWith("repo:site.standard.graph."))).toEqual([
      "repo:site.standard.graph.subscription?action=create&action=delete",
    ]);
    expect(SKYREADER_REPO_SCOPES).toEqual([
      "repo:app.skyreader.feed.subscription?action=create&action=update&action=delete",
    ]);
    expect(USER_INPUT_OAUTH_SCOPE).toBe("repo:app.userinput.discussion?action=create");
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("include:app.userinput.authFull");
    expect(USER_INPUT_BLOB_OAUTH_SCOPE).toBe("blob:image/*");
    expect(BLUESKY_MODERATION_RPC_SCOPES).toEqual([
      "rpc:app.bsky.actor.getPreferences?aud=*",
      "rpc:app.bsky.graph.getBlocks?aud=*",
      "rpc:app.bsky.graph.getMutes?aud=*",
      "rpc:app.bsky.graph.getListMutes?aud=*",
      "rpc:app.bsky.graph.getListBlocks?aud=*",
      "rpc:app.bsky.graph.getList?aud=*",
    ]);
    expect(BLUESKY_MUTE_RPC_SCOPES).toEqual([
      "rpc:app.bsky.graph.muteActor?aud=*",
      "rpc:app.bsky.graph.unmuteActor?aud=*",
      "rpc:app.bsky.graph.muteThread?aud=*",
      "rpc:app.bsky.graph.unmuteThread?aud=*",
    ]);
  });

  it("grants only implemented Semble writes and no collection administration", () => {
    expect(SEMBLE_REPO_OAUTH_SCOPES).toEqual([
      "repo:network.cosmik.card?action=create&action=update",
      "repo:network.cosmik.collectionLink?action=create&action=delete",
      "repo:network.cosmik.collectionLinkRemoval?action=create",
      "repo:network.cosmik.connection?action=create&action=update&action=delete",
    ]);
    for (const scope of SEMBLE_REPO_OAUTH_SCOPES) expect(AT_PROTO_OAUTH_SCOPES.split(" ")).toContain(scope);
    expect(AT_PROTO_OAUTH_SCOPES).not.toContain("repo:network.cosmik.collection?");
  });
});

it("declares both installed and new native clients during the scope transition", () => {
  const metadata = JSON.parse(readFileSync(join(import.meta.dir, "../../public/ios-client-metadata.json"), "utf8")) as { scope: string };
  const native = readFileSync(join(import.meta.dir, "../../../apple/SocialWire/Services/ATProtoOAuthService.swift"), "utf8");
  const scopeArray = native.split("static let featureScopeCatalog = [")[1]?.split("].joined(separator:")[0];
  expect(scopeArray).toBeDefined();
  const nativeScopes = [...scopeArray!.matchAll(/^\s*"([^"\n]+)"/gm)].map(match => match[1]);
  expect(nativeScopes.join(" ")).toBe(AT_PROTO_OAUTH_SCOPES);
  expect(native).toContain("static var scopes: String");
  expect(native).toContain("SocialWireAPIEnvironment.podcastsEnabled");
  expect(native).toContain("? featureScopeCatalog");
  expect(native).toContain(": removingPodcastPermissions(from: featureScopeCatalog)");
  const legacyScopes = readFileSync(join(import.meta.dir, "../../../../services/appview/internal/edge/legacy_ios_scopes.txt"), "utf8").trim().split(/\s+/);
  expect(legacyScopes).toHaveLength(93);
  expect(legacyScopes).toContain("blob:*/*");
  expect(legacyScopes).toContain("include:app.userinput.authFull");
  expect(metadata.scope.split(" ")).toEqual([...new Set([...AT_PROTO_OAUTH_SCOPES.split(" "), ...legacyScopes, ...LEGACY_READER_OAUTH_SCOPES, ...HISTORICAL_WEB_OAUTH_SCOPES, ...LEGACY_APPVIEW_BOUND_RPC_SCOPES])]);
  for (const scope of legacyScopes) expect(metadata.scope.split(" ")).toContain(scope);
  const metadataPermissions = new ScopePermissions(metadata.scope.split(" ").filter(isAtprotoOauthScope));
  for (const scope of nativeScopes.filter(scope => scope.startsWith("repo:"))) {
    const [collection, query] = scope.slice(5).split("?");
    for (const action of new URLSearchParams(query).getAll("action")) {
      expect(metadataPermissions.allowsRepo({ collection, action: action as "create" | "update" | "delete" })).toBe(true);
    }
  }
  expect(nativeScopes).not.toContain("blob:*/*");
  expect(nativeScopes).not.toContain("include:app.userinput.authFull");
  const permissions = new ScopePermissions(nativeScopes.filter(isAtprotoOauthScope));
  expect(permissions.allowsRepo({ collection: "network.cosmik.connection", action: "delete" })).toBe(true);
  expect(permissions.allowsRepo({ collection: "network.cosmik.card", action: "delete" })).toBe(false);
  expect(nativeScopes).toContain("repo:app.thesocialwire.readState?action=create&action=update&action=delete");
  expect(nativeScopes).toContain("repo:app.thesocialwire.readStateChunk?action=create&action=update&action=delete");
});


it("declares every literal in an existing reader grant upgrade for both clients", () => {
  const oldGrant = ["atproto", ...LEGACY_READER_OAUTH_SCOPES].join(" ");
  const upgraded = fullOAuthPermissionUpgradeScope(oldGrant).split(/\s+/);
  for (const file of ["client-metadata.json", "ios-client-metadata.json"]) {
    const metadata = JSON.parse(readFileSync(join(import.meta.dir, "../../public", file), "utf8")) as { scope: string };
    const declared = new Set(metadata.scope.split(/\s+/));
    for (const token of upgraded) expect(declared.has(token)).toBe(true);
    for (const old of LEGACY_READER_OAUTH_SCOPES) {
      expect(declared.has(old)).toBe(true);
      expect(upgraded).toContain(old);
      expect(AT_PROTO_OAUTH_SCOPES.split(" ")).not.toContain(old);
      expect(READER_OAUTH_SCOPES.split(" ")).not.toContain(old);
    }
  }
});


it("preserves every historically published Web token as an exact metadata declaration", () => {
  const history = JSON.parse(readFileSync(join(import.meta.dir, "fixtures/historicalWebOAuthScopes.json"), "utf8")) as {
    snapshotCount: number; tokens: { scope: string; firstPublishedCommit: string; date: string }[];
  };
  expect(history.snapshotCount).toBe(47);
  expect(HISTORICAL_WEB_OAUTH_SCOPES).toHaveLength(33);
  for (const legacy of HISTORICAL_WEB_OAUTH_SCOPES) {
    // Development actively uses some historical permissions for its retained features.
    expect(AT_PROTO_OAUTH_METADATA_SCOPES.split(" ")).toContain(legacy);
    expect(history.tokens.some(item => item.scope === legacy)).toBe(true);
  }
  for (const file of ["client-metadata.json", "ios-client-metadata.json"]) {
    const metadata = JSON.parse(readFileSync(join(import.meta.dir, "../../public", file), "utf8")) as { scope: string };
    const declared = new Set(metadata.scope.split(/\s+/));
    const historicalTokens = file === "client-metadata.json" ? history.tokens
      : history.tokens.filter(token => new Set<string>(HISTORICAL_WEB_OAUTH_SCOPES).has(token.scope));
    for (const token of historicalTokens) {
      expect(token.firstPublishedCommit).toMatch(/^[a-f0-9]{40}$/);
      expect(token.date).toMatch(/^2026-\d{2}-\d{2}$/);
      expect(declared.has(token.scope)).toBe(true);
      const upgrade = fullOAuthPermissionUpgradeScope(`atproto ${token.scope}`).split(/\s+/);
      for (const scope of upgrade) expect(declared.has(scope)).toBe(true);
    }
    expect([...declared].some(scope => scope.startsWith("transition:"))).toBe(false);
  }
});
