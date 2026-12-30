import { compilePostText } from "./composePostText";
import { AppBskyFeedPost } from "@atproto/api";
import { TID } from "@atproto/common-web";
import { cidForLex } from "@atproto/lex-cbor";
import { lexParse } from "@atproto/lex-json";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createOAuthAgent } from "@/lib/atprotoClient";
import { postTextLength, prepareBlueskyPost } from "./blueskyComposeClient";
import type { ComposeLinkPreview } from "./blueskyExternalEmbed";
import type { ComposerMedia } from "./composerMedia";
import { mediaHasContent, mediaReady } from "./composerMedia";
import { forgetBlueskyVideo } from "./blueskyVideoUpload";
import type { AppBskyDraftDefs, AppBskyFeedDefs } from "@atproto/api";
import type { ThreadActor } from "./threadActorResolver";

type Reference = { uri: string; cid: string };
export type ThreadSegment = { id: string; text: string; actorDid?: string; removedLinkUrl?: string; linkPreview?: ComposeLinkPreview; media?: ComposerMedia; replyTo?: AppBskyFeedDefs.PostView; quoteTo?: AppBskyFeedDefs.PostView; topic?: string; tags?: string[]; nativeDraftPost?: AppBskyDraftDefs.DraftPost; unavailableDraftMedia?: boolean };
export type ThreadPublication = { did: string; segments: { draft: ThreadSegment; rkey: string; record?: AppBskyFeedPost.Record; attempted?: boolean; result?: Reference }[] };

export function validThreadText(text: string, media?: ComposerMedia, hasQuote = false) {
  const { graphemes, bytes } = postTextLength(text);
  return (!!compilePostText(text).text.trim() || mediaHasContent(media) || hasQuote) && mediaReady(media) && graphemes <= 300 && bytes <= 3000;
}

export function newThreadPublication(did: string, segments: ThreadSegment[]): ThreadPublication {
  if (!segments.length || !segments.every(segment => validThreadText(segment.text, segment.media, !!segment.quoteTo))) throw new Error("Every Post Needs Text Or Ready Media Within The Size Limit.");
  return { did, segments: segments.map(draft => ({ draft: { ...draft }, rkey: TID.nextStr() })) };
}

/** Keep this operation for retries: every segment has one immutable PDS key. */
export async function publishBlueskyThread(args: {
  session: OAuthSession;
  publication: ThreadPublication;
  assertCurrentAccount: () => void;
  resolveActor?: (did: string) => Promise<ThreadActor>;
  onProgress?: (completed: number) => void;
  onMediaProgress?: (message: string) => void;
  checkpoint?: () => Promise<void>;
}): Promise<Reference[]> {
  const { publication, session, assertCurrentAccount } = args;
  if (publication.did !== session.did) throw new Error("Your Account Changed. Reopen the Composer.");
  assertCurrentAccount();
  const actors = new Map<string, ThreadActor>([[session.did, { session, assertCurrentAccount }]]);
  for (const { draft } of publication.segments) {
    const did = draft.actorDid ?? publication.did;
    if (actors.has(did)) continue;
    const actor = await args.resolveActor?.(did);
    if (actor?.session.did !== did) throw new Error("The Posting Account Is Unavailable.");
    actors.set(did, { session: actor.session, assertCurrentAccount: () => { assertCurrentAccount(); actor.assertCurrentAccount(); } });
  }
  // Resolve and validate each segment independently before creating any records.
  for (const [index, segment] of publication.segments.entries()) {
    const actor = actors.get(segment.draft.actorDid ?? publication.did)!;
    actor.assertCurrentAccount();
    segment.record ??= await prepareBlueskyPost({ ...segment.draft, topic: index === 0 ? segment.draft.topic : undefined, ...actor, onMediaProgress: message => args.onMediaProgress?.(`Post ${index + 1}: ${message}`) });
    await args.checkpoint?.();
  }

  const first = publication.segments[0];
  for (let index = 0; index < publication.segments.length; index++) {
    const segment = publication.segments[index];
    const actor = actors.get(segment.draft.actorDid ?? publication.did)!;
    const checkActor = actor.assertCurrentAccount;
    checkActor();
    const agent = createOAuthAgent(actor.session);
    if (!segment.result) {
      // Keep the original record for a retry after an ambiguous write.
      if (index > 0 && !segment.attempted) {
        segment.record!.reply = { root: first.record!.reply?.root ?? first.result!, parent: publication.segments[index - 1].result! };
      }
      // A previous timeout can have committed the record. Read that exact key first,
      // and fail closed on errors other than confirmed absence.
      if (segment.attempted) {
        try {
          const existing = await agent.com.atproto.repo.getRecord({ repo: actor.session.did, collection: "app.bsky.feed.post", rkey: segment.rkey });
          checkActor();
          const expected = (await cidForLex(lexParse(JSON.stringify(segment.record), { strict: true }))).toString();
          if (existing.data.cid !== expected) throw new Error("A Thread Post Changed on Your PDS. Review It Before Retrying.");
          segment.result = { uri: existing.data.uri, cid: existing.data.cid };
        } catch (error) {
          if (!(error && typeof error === "object" && "error" in error && error.error === "RecordNotFound")) throw error;
        }
      }
      if (!segment.result) {
        checkActor();
        segment.attempted = true;
        await args.checkpoint?.();
        checkActor();
        const result = await agent.com.atproto.repo.createRecord({ repo: actor.session.did, collection: "app.bsky.feed.post", rkey: segment.rkey, record: segment.record! });
        segment.result = { uri: result.data.uri, cid: result.data.cid };
      }
    }
    checkActor();
    await args.checkpoint?.();
    if (segment.draft.media?.kind === "video") forgetBlueskyVideo(actor.session.did, segment.draft.media.id);
    args.onProgress?.(index + 1);
  }
  return publication.segments.map(segment => segment.result!);
}
