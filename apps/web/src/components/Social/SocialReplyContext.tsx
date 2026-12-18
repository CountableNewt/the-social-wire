"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { hydrateBlueskySocialPage } from "@/lib/blueskySocialClient";
import { socialReplyMetadata } from "@/lib/socialReplyMetadata";
import { isPendingSocialReplyPost } from "@/lib/pendingSocialReplyPost";
import type { ReactNode } from "react";
import { AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { moderateSocialPost } from "./socialModeration";
import { SocialPostCard } from "./SocialPostCard";
import { Button } from "@/components/ui/button";

export function SocialReplyContext({ reply, postUri, moderation, onOpenPost, onShowThread, parentActions }: {
  reply: NonNullable<AppBskyFeedDefs.FeedViewPost["reply"]>;
  postUri: string;
  moderation: ModerationOpts;
  onOpenPost: (post: AppBskyFeedDefs.PostView) => void;
  onShowThread: () => void;
  parentActions?: ReactNode;
}) {
  const terms = useSocialTerminology();
  const parent = reply.parent;
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const root = reply.root;
  const known = AppBskyFeedDefs.isPostView(root) ? new Map([[root.uri, root]]) : undefined;
  const context = AppBskyFeedDefs.isPostView(parent) ? socialReplyMetadata({ post: parent }, known) : undefined;
  const missing = isPendingSocialReplyPost(context?.parent) ? context.parent.uri : undefined;
  const lookup = useQuery({
    queryKey: ["blueskySocial", session?.did, "parentContext", oauthSessionReloadSeq, AppBskyFeedDefs.isPostView(parent) ? parent.cid : undefined, missing, moderation.prefs.labelers.map(l => l.did)],
    enabled: !!missing && !!session && session.did === moderation.userDid,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || !AppBskyFeedDefs.isPostView(parent)) return null;
      const page = await hydrateBlueskySocialPage(oauth, { feed: [{ post: parent, reply: context }] }, signal, moderation);
      return page.feed[0]?.reply ?? null;
    },
    staleTime: 30_000,
    retry: false,
  });
  if (AppBskyFeedDefs.isBlockedPost(parent)) return null;
  if (AppBskyFeedDefs.isPostView(parent) && parent.uri === postUri) return null;
  const content = AppBskyFeedDefs.isPostView(parent) ? moderateSocialPost(parent, moderation).ui("contentList") : undefined;
  const withheld = content && (content.filter || content.blur || content.noOverride);
  return <section aria-label={`Parent ${terms.post}`} className="flex min-w-0 flex-col gap-2 border-b border-border pb-3">
    {withheld ? <p className="text-sm text-muted-foreground">Original {terms.post} withheld by your moderation settings.</p> : AppBskyFeedDefs.isPostView(parent) ? <SocialPostCard embedded item={{ post: parent, reply: missing ? lookup.data ?? context : context }} actions={parentActions} moderation={moderation} onOpen={() => onOpenPost(parent)} onOpenPost={onOpenPost} /> : <>
      {AppBskyFeedDefs.isNotFoundPost(parent) && parent.notFound === true ? <p className="text-sm text-muted-foreground">Original {terms.post} unavailable.</p> : null}
      <Button variant="outline" size="sm" className="self-start" onClick={onShowThread}>Show Thread</Button>
    </>}
  </section>;
}
