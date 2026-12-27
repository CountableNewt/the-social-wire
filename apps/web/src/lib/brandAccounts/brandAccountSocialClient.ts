import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { resolvePostText } from "@/lib/composePostText";
import { ComAtprotoRepoStrongRef, type AppBskyEmbedRecord, type AppBskyFeedDefs } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createOAuthAgent } from "@/lib/atprotoClient";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";
import { composeExternalEmbed, type ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import type { ComposerMedia } from "@/lib/composerMedia";
import { validThreadText } from "@/lib/blueskyThreadClient";
import { composeMediaEmbed } from "@/lib/blueskyMediaEmbed";

function brandQuoteEmbed(post: AppBskyFeedDefs.PostView): AppBskyEmbedRecord.Main & { $type: "app.bsky.embed.record" } {
  if (post.viewer?.embeddingDisabled) throw new Error("Quotes are disabled for this post.");
  const record = { uri: post.uri, cid: post.cid };
  if (!ComAtprotoRepoStrongRef.validateMain(record).success || !/^at:\/\/did:[^/?#]+\/app\.bsky\.feed\.post\/[^/?#]+$/.test(record.uri)) {
    throw new Error("This quote requires a valid post reference.");
  }
  return { $type: "app.bsky.embed.record", record };
}

export async function publishBrandPost(args: { session: OAuthSession; text: string; media?: ComposerMedia; linkPreview?: ComposeLinkPreview; parent?: AppBskyFeedDefs.PostView; quoteTo?: AppBskyFeedDefs.PostView; assertCurrentActor: () => void }) {
  const assertAvailable = () => { args.assertCurrentActor(); };

  if (!validThreadText(args.text, args.media, !!args.quoteTo)) throw new Error("Add Text Or Ready Photos Within The Post Size Limit.");
  let reply;
  if (args.parent) {
    const parent = { uri: args.parent.uri, cid: args.parent.cid };
    const record = validateSocialPostRecord(args.parent.record);
    if (!record.success || !ComAtprotoRepoStrongRef.validateMain(parent).success) throw new Error("The Reply Target Is Unavailable.");
    reply = { parent, root: record.value.reply?.root ?? parent };
    if (!ComAtprotoRepoStrongRef.validateMain(reply.root).success) throw new Error("The Reply Thread Is Invalid.");
  }
  const quote = args.quoteTo ? brandQuoteEmbed(args.quoteTo) : undefined;
  assertAvailable();
  const compiled = await resolvePostText(args.text, createAuthenticatedAppViewAgent(args.session));
  const facets = compiled.facets;
  assertAvailable();
  const external = args.media ? await composeMediaEmbed(args.session, args.media, assertAvailable) : await composeExternalEmbed(args.session, args.text, args.linkPreview, assertAvailable);
  const embed = quote && external ? { $type: "app.bsky.embed.recordWithMedia" as const, record: quote, media: external } : quote ?? external;
  assertAvailable();
  const result = await createOAuthAgent(args.session).post({ text: compiled.text, ...(facets?.length ? { facets } : {}), ...(reply ? { reply } : {}), ...(embed ? { embed } : {}) });
  assertAvailable();
  return result;
}
