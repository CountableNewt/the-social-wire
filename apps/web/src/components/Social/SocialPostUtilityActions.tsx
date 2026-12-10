"use client";

import { type ReactNode, useState } from "react";
import Link from "next/link";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Copy, MoreHorizontal, Send, Share } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { socialPostUrl } from "./socialUrls";
import { SocialPostManagement } from "./SocialPostManagement";

export function SocialPostUtilityActions({ uri, className, post, moderation, children }: { children?: ReactNode; uri: string; className: string; post?: AppBskyFeedDefs.PostView; moderation?: ModerationOpts }) {
  const [status, setStatus] = useState("");
  const url = socialPostUrl(uri);
  const messageHref = url ? `/social/messages?draft=${encodeURIComponent(url)}` : undefined;
  async function copyLink() {
    setStatus("");
    try {
      if (!url) return;
      await navigator.clipboard.writeText(url);
      setStatus("Post Link Copied");
    } catch {
      setStatus("Unable to copy the post link. Please try again.");
    }
  }
  async function sharePost() {
    if (!url) return;
    if (!navigator.share) return copyLink();
    setStatus("");
    try {
      await navigator.share({ url });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setStatus("Unable to share the post. Use Copy Link in More Post Actions.");
    }
  }
  const items = <>
    <DropdownMenuItem disabled={!url} render={<Link href={messageHref ?? "/social/messages"} />}><Send className="size-4" />Send Message</DropdownMenuItem>
    <DropdownMenuItem disabled={!url} onClick={() => { void copyLink(); }}><Copy className="size-4" />Copy Link</DropdownMenuItem>
  </>;
  return <div className="ml-auto grid max-w-full grid-cols-4 items-center gap-x-1 sm:gap-x-2">
    {messageHref ? (
      <Link href={messageHref} prefetch={false} className={className} aria-label="Send Post in a Message" title="Send Post in a Message"><Send aria-hidden="true" className="size-4" /></Link>
    ) : (
      <button className={className} disabled aria-label="Send Post in a Message"><Send aria-hidden="true" className="size-4" /></button>
    )}
    <button className={className} aria-label="Share Post" title="Share Post" disabled={!url} onClick={sharePost}><Share aria-hidden="true" className="size-4" /></button>
    {children}
    {post && moderation && post.author.did === moderation.userDid ? <SocialPostManagement key={`${moderation.userDid}:${uri}`} post={post} moderation={moderation} className={className}>{items}</SocialPostManagement> : <DropdownMenu>
      <DropdownMenuTrigger className={className} aria-label="More Post Actions"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40" onClick={event => event.stopPropagation()}>
        {items}
      </DropdownMenuContent>
    </DropdownMenu>}
    {status ? <p role="status" className="col-span-full max-w-40 text-right text-xs text-muted-foreground">{status}</p> : null}
  </div>;
}
