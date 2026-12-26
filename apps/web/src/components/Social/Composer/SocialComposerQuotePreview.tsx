"use client";

import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { SocialPostCard } from "../SocialPostCard";

/**
 * Renders the quoted post preview BELOW the composer text with a straight
 * vertical rounded-end accent bar, mirroring how quote posts appear in the feed.
 */
export function SocialComposerQuotePreview({
  post,
  moderation,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
}) {
  return (
    <div
      data-composer-quote-preview=""
      className="composer-quote-bar max-h-48 overflow-y-auto rounded-xl border border-border/75 bg-muted/40 py-2.5 pr-3"
    >
      <SocialPostCard showListening={false} item={{ post }} moderation={moderation} embedded />
    </div>
  );
}
