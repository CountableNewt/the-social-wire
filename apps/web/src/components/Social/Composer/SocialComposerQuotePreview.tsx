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
  onRemove,
  disabled = false,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  const preview = (
    <div
      data-composer-quote-preview=""
      className="composer-quote-bar max-h-48 overflow-y-auto rounded-xl border border-border/75 bg-muted/40 py-2.5 pr-3"
    >
      <SocialPostCard showListening={false} item={{ post }} moderation={moderation} embedded />
    </div>
  );
  if (!onRemove) return preview;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {preview}
      <button
        type="button"
        disabled={disabled}
        onClick={onRemove}
        className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
      >
        Remove Quote
      </button>
    </div>
  );
}
