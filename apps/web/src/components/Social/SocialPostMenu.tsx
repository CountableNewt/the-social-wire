"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useState } from "react";
import Link from "next/link";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Bookmark, Copy, MoreHorizontal, Send } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { socialPostUrl } from "./socialUrls";
import { SocialPostManagement } from "./SocialPostManagement";

export interface SocialPostBookmarkAction {
  saved: boolean;
  isPending: boolean;
  toggle: () => void;
}

export function SocialPostMenu({
  uri,
  className,
  post,
  moderation,
  bookmark,
}: {
  uri: string;
  className: string;
  post?: AppBskyFeedDefs.PostView;
  moderation?: ModerationOpts;
  bookmark?: SocialPostBookmarkAction;
}) {
  const terms = useSocialTerminology();
  const [status, setStatus] = useState("");
  const url = socialPostUrl(uri);
  const messageHref = url ? `/social/messages?draft=${encodeURIComponent(url)}` : undefined;
  async function copyLink() {
    setStatus("");
    try {
      if (!url) return;
      await navigator.clipboard.writeText(url);
      setStatus(`${terms.post} Link Copied`);
    } catch {
      setStatus(`Unable to copy the ${terms.post} link. Please try again.`);
    }
  }
  const items = <>
    <DropdownMenuItem disabled={!url} render={<Link href={messageHref ?? "/social/messages"} />}><Send className="size-4" />Send Message</DropdownMenuItem>
    {bookmark ? (
      <DropdownMenuItem data-social-action="bookmark" disabled={bookmark.isPending} onClick={bookmark.toggle}>
        <Bookmark className={`size-4 ${bookmark.saved ? "fill-current" : ""}`} />
        {bookmark.saved ? "Remove Bookmark" : `Bookmark ${terms.post}`}
      </DropdownMenuItem>
    ) : null}
    <DropdownMenuItem disabled={!url} onClick={() => { void copyLink(); }}><Copy className="size-4" />Copy Link</DropdownMenuItem>
  </>;
  return <div className="ml-auto flex flex-col items-end">
    {post && moderation && post.author.did === moderation.userDid ? <SocialPostManagement key={`${moderation.userDid}:${uri}`} post={post} moderation={moderation} className={className}>{items}</SocialPostManagement> : <DropdownMenu>
      <DropdownMenuTrigger className={className} aria-label={`More ${terms.post} Actions`}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40" onClick={event => event.stopPropagation()}>
        {items}
      </DropdownMenuContent>
    </DropdownMenu>}
    {status ? <p role="status" className="max-w-40 text-right text-xs text-muted-foreground">{status}</p> : null}
  </div>;
}
