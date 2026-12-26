"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { AppBskyDraftDefs } from "@atproto/api";
import { Button } from "@/components/ui/button";

export function SocialDraftRow({ draft, onOpen, onDelete, disabled, deletionPending = false }: {
  draft: AppBskyDraftDefs.DraftView;
  onOpen: () => void;
  onDelete?: () => void;
  disabled: boolean;
  deletionPending?: boolean;
}) {
  const terms = useSocialTerminology();
  const posts = draft.draft.posts;
  const snippet = posts.map(post => post.text).filter(text => text.trim()).join("\n").slice(0, 280) || "Untitled Draft";
  const hasPrivateMedia = posts.some(post => post.embedImages?.some(image => image.localRef.path.startsWith("socialwire-private://")));
  const hasLocalMedia = posts.some(post => !!(post.embedImages?.some(image => !image.localRef.path.startsWith("socialwire-private://")) || post.embedVideos?.length || (post as unknown as { embedGallery?: unknown }).embedGallery));
  const updated = new Date(draft.updatedAt);
  return <article className="rounded-xl border bg-card p-4">
    <button type="button" className="w-full space-y-2 text-left disabled:opacity-50" disabled={disabled || deletionPending} onClick={onOpen} aria-label={`Open Draft: ${snippet}`}>
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{snippet}</p>
      <p className="text-xs text-muted-foreground">{posts.length} {posts.length === 1 ? terms.post : terms.posts} · <time dateTime={draft.updatedAt}>{Number.isNaN(updated.getTime()) ? "Unknown Update Time" : updated.toLocaleString()}</time></p>
      {hasLocalMedia ? <p className="text-xs text-muted-foreground">Media is available on the original device. Open this draft there to restore attachments.</p> : null}
      {hasPrivateMedia ? <p className="text-xs text-muted-foreground">Private attachments restore when you open this draft.</p> : null}
      {deletionPending ? <p className="text-xs text-muted-foreground">Deletion is pending. Retry to finish removing this draft and its private files.</p> : null}
    </button>
    {onDelete ? <div className="mt-3 flex justify-end"><Button variant="outline" size="sm" disabled={disabled} onClick={onDelete}>{deletionPending ? "Retry Delete" : "Delete Draft"}</Button></div> : null}
  </article>;
}
