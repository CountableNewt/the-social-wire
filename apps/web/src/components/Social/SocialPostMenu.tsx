"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { ReactNode } from "react";
import Link from "next/link";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Bookmark, Copy, MoreHorizontal, Send, Users } from "lucide-react";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";
import type { AccountAction } from "./SocialActionAccountDialog";
import { socialPostUrl } from "./socialUrls";
import { SocialPostManagement } from "./SocialPostManagement";
import { useSocialModerationMenu } from "./useSocialModerationMenu";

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
  actor,
  onActAs,
}: {
  uri: string;
  className: string;
  post?: AppBskyFeedDefs.PostView;
  moderation?: ModerationOpts;
  bookmark?: SocialPostBookmarkAction;
  actor?: SocialActorScope;
  onActAs?: (action: AccountAction) => void;
}) {
  const terms = useSocialTerminology();
  const url = socialPostUrl(uri);
  const messageHref = url ? `/social/messages?draft=${encodeURIComponent(url)}` : undefined;
  async function copyLink() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`${terms.post} Link Copied`, { id: "copy-post-link" });
    } catch {
      toast.error(`Unable to Copy the ${terms.post} Link`, { id: "copy-post-link", description: "Please try again." });
    }
  }
  const baseItems = <>
    <DropdownMenuItem disabled={!url} render={<Link href={messageHref ?? "/social/messages"} />}><Send className="size-4" />Send Message</DropdownMenuItem>
    {bookmark ? (
      <DropdownMenuItem data-social-action="bookmark" disabled={bookmark.isPending} onClick={bookmark.toggle}>
        <Bookmark className={`size-4 ${bookmark.saved ? "fill-current" : ""}`} />
        {bookmark.saved ? "Remove Bookmark" : `Bookmark ${terms.post}`}
      </DropdownMenuItem>
    ) : null}
    <DropdownMenuItem disabled={!url} onClick={() => { void copyLink(); }}><Copy className="size-4" />Copy Link</DropdownMenuItem>
  </>;
  return <div className="ml-auto flex">
    {post && moderation ? (
      <AuthenticatedSocialPostMenu
        uri={uri}
        post={post}
        moderation={moderation}
        actor={actor}
        className={className}
        onActAs={onActAs}
      >
        {baseItems}
      </AuthenticatedSocialPostMenu>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger className={className} aria-label={`More ${terms.post} Actions`}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40" onClick={event => event.stopPropagation()}>
          {baseItems}
        </DropdownMenuContent>
      </DropdownMenu>
    )}
  </div>;
}

function AuthenticatedSocialPostMenu({
  uri,
  post,
  moderation,
  actor,
  className,
  onActAs,
  children,
}: {
  uri: string;
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  actor?: SocialActorScope;
  className: string;
  onActAs?: (action: AccountAction) => void;
  children: ReactNode;
}) {
  const terms = useSocialTerminology();
  const { session } = useAuth();
  const ownerDid = session?.did ?? "";
  const accounts = useBrandAccounts(ownerDid);
  const moderationMenu = useSocialModerationMenu({ account: post.author, post, moderation, actor });
  const canManage =
    post.author.did === moderation.userDid ||
    (!!ownerDid && (post.author.did === ownerDid || accounts.includes(post.author.did)));
  const items = <>
    {children}
    {onActAs && accounts.length > 0 ? (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Users className="size-4" />
          Act As
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-40" onClick={event => event.stopPropagation()}>
          <DropdownMenuItem onClick={() => onActAs("like")}>Like</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onActAs("repost")}>Repost</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onActAs("reply")}>Reply</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onActAs("quote")}>Quote {terms.post}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onActAs("bookmark")}>Bookmark</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ) : null}
    {moderationMenu.items}
  </>;
  if (canManage) {
    return <>
      <SocialPostManagement
        key={`${moderation.userDid}:${post.author.did}:${uri}`}
        post={post}
        moderation={moderation}
        actor={actor}
        className={className}
      >
        {items}
      </SocialPostManagement>
      {moderationMenu.dialogs}
    </>;
  }
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger className={className} aria-label={`More ${terms.post} Actions`}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40" onClick={event => event.stopPropagation()}>
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
    {moderationMenu.dialogs}
  </>;
}
