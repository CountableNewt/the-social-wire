"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pin, PinOff, RefreshCw } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useEuroskyTopic, useEuroskyTopicPosts } from "@/hooks/useEuroskyTopics";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useSocialWorkspaceSession } from "@/hooks/useSocialWorkspace";
import { socialErrorMessage, socialFeedHref } from "@/lib/blueskySocialClient";
import { cleanEuroskyTopic, euroskyTopicKey } from "@/lib/euroskyTopics/topicTag";
import { changeSocialSavedFeed } from "@/lib/socialFeedDirectoryClient";
import { toast } from "@/lib/toast";
import { InteractiveSocialPost } from "./InteractiveSocialPost";
import { SocialComposeButton } from "./SocialComposeButton";
import { SocialModerationRecovery } from "./SocialModerationRecovery";
import { SocialTimelineSkeleton } from "./SocialTimelineSkeleton";
import { moderateSocialPost } from "./socialModeration";
import { socialActionError } from "./socialActionError";

function formatTopicCounts(postCount: number, authorCount: number): string {
  const postsLabel = `${postCount.toLocaleString()} ${postCount === 1 ? "post" : "posts"}`;
  const peopleLabel = `${authorCount.toLocaleString()} ${authorCount === 1 ? "person" : "people"}`;
  return `${postsLabel} · ${peopleLabel} in the last 7 days`;
}

export function SocialTopicPage() {
  const { session } = useAuth();
  const params = useSearchParams();
  const rawTopic = (params?.get("topic") ?? "").slice(0, 640);
  return <SocialTopicViewer key={`${session?.did ?? "signed-out"}:${euroskyTopicKey(rawTopic)}`} rawTopic={rawTopic} />;
}

function SocialTopicViewer({ rawTopic }: { rawTopic: string }) {
  const terms = useSocialTerminology();
  const { session } = useAuth();
  const { did, requireSession } = useSocialWorkspaceSession();
  const router = useRouter();
  const cache = useQueryClient();
  const cleaned = cleanEuroskyTopic(rawTopic);
  const valid = !!euroskyTopicKey(cleaned);

  const catalog = useBlueskySocialCatalog();
  const availableModeration = catalog.data?.moderation;
  const moderation = !catalog.isError && availableModeration?.userDid === session?.did ? availableModeration : undefined;
  const topicInfo = useEuroskyTopic(valid ? cleaned : undefined, valid);
  const postsQuery = useEuroskyTopicPosts(valid ? cleaned : undefined, moderation);

  const displayTitle = topicInfo.data?.displayName || cleaned || "Topic";
  const feedUri = topicInfo.data?.feed;
  const savedFeed = feedUri ? catalog.data?.feeds.find(item => item.kind === "feed" && item.uri === feedUri) : undefined;
  const isPinned = !!savedFeed?.pinned;

  const pinFeed = useMutation({
    mutationFn: ({ uri, action }: { uri: string; action: "pin" | "unpin" }) =>
      changeSocialSavedFeed(requireSession(), uri, action),
    onMutate: () => ({ did }),
    onSuccess: async (_result, variables, context) => {
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["blueskySocial", context.did, "catalog"] }),
        cache.invalidateQueries({ queryKey: ["blueskySocial", context.did, "savedGenerators"] }),
      ]);
      toast.success(variables.action === "pin" ? "Topic Feed Pinned" : "Topic Feed Unpinned");
    },
    onError: error => {
      toast.error("Could Not Update Topic Feed", {
        description: socialActionError(socialErrorMessage(error)),
      });
    },
  });

  const seen = new Set<string>();
  const posts = moderation
    ? (postsQuery.data?.pages.flatMap(page => page.posts) ?? []).filter(post => {
        if (seen.has(post.uri) || moderateSocialPost(post, moderation).ui("contentList").filter) return false;
        seen.add(post.uri);
        return true;
      })
    : [];

  const error = catalog.isError
    ? socialErrorMessage(catalog.error)
    : postsQuery.isError && !postsQuery.isFetchNextPageError
      ? socialErrorMessage(postsQuery.error)
      : undefined;

  async function refresh() {
    await Promise.all([
      catalog.refetch(),
      topicInfo.refetch(),
      postsQuery.refetch(),
    ]);
  }

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col">
      <FeedHeader
        title={displayTitle}
        subtitle="Topic"
        leading={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Back"
            title="Back"
            className="min-h-11 min-w-11"
            onClick={() => router.back()}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
        }
      >
        <div className="flex items-center gap-1.5">
          {feedUri ? (
            <>
              <Button
                variant={isPinned ? "secondary" : "outline"}
                size="sm"
                disabled={pinFeed.isPending}
                onClick={() => pinFeed.mutate({ uri: feedUri, action: isPinned ? "unpin" : "pin" })}
              >
                {isPinned ? <PinOff aria-hidden="true" className="mr-1.5 size-4" /> : <Pin aria-hidden="true" className="mr-1.5 size-4" />}
                {isPinned ? "Unpin Feed" : "Pin Feed"}
              </Button>
              <Link
                className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
                href={socialFeedHref({ kind: "feed", uri: feedUri, name: displayTitle, pinned: isPinned })}
              >
                Open Feed
              </Link>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className="size-9 shrink-0"
            aria-label="Refresh Topic"
            disabled={!valid || postsQuery.isFetching}
            onClick={() => { void refresh(); }}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </FeedHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
        <div className="mx-auto my-2 flex w-[calc(100%-1rem)] max-w-2xl flex-col gap-4">
          {!valid ? (
            <section role="alert" className={`${floatingGlassClasses} p-4 text-sm text-muted-foreground`}>
              Choose a valid topic to view its {terms.posts.toLowerCase()}.
            </section>
          ) : (
            <>
              {topicInfo.data && topicInfo.data.postCount > 0 ? (
                <section aria-label="Topic Summary" className={`${floatingGlassClasses} flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-muted-foreground`}>
                  <span>{formatTopicCounts(topicInfo.data.postCount, topicInfo.data.authorCount)}</span>
                  {topicInfo.data.topicPostCount > 0 ? (
                    <span className="text-xs">
                      {topicInfo.data.topicPostCount.toLocaleString()} tagged directly
                    </span>
                  ) : null}
                </section>
              ) : null}

              {error ? (
                <section role="alert" className={`${floatingGlassClasses} flex flex-col items-start gap-3 p-4`}>
                  <h2 className="text-lg font-semibold">Topic Unavailable</h2>
                  <p className="text-sm text-muted-foreground">{error}</p>
                  <Button variant="outline" onClick={() => { void refresh(); }}>Try Again</Button>
                </section>
              ) : !moderation || postsQuery.isPending ? (
                <SocialTimelineSkeleton />
              ) : posts.length === 0 ? (
                <section className={`${floatingGlassClasses} flex flex-col gap-2 px-4 py-10 text-center`}>
                  <h2 className="text-lg font-semibold">No {terms.posts} Yet</h2>
                  <p className="text-sm text-muted-foreground">
                    Be the first to share a {terms.post.toLowerCase()} in {displayTitle}.
                  </p>
                </section>
              ) : (
                <div className="flex flex-col gap-4">
                  {posts.map(post => (
                    <InteractiveSocialPost key={post.uri} item={{ post }} moderation={moderation} />
                  ))}
                  {postsQuery.isFetchNextPageError ? (
                    <p role="alert" className="px-2 text-sm text-destructive">
                      Older {terms.posts} could not be loaded. Use Load More to retry.
                    </p>
                  ) : null}
                  {postsQuery.hasNextPage ? (
                    <Button
                      variant="outline"
                      disabled={postsQuery.isFetchingNextPage}
                      onClick={() => { void postsQuery.fetchNextPage(); }}
                    >
                      {postsQuery.isFetchingNextPage ? "Loading…" : "Load More"}
                    </Button>
                  ) : null}
                </div>
              )}

              {error?.includes("moderation settings") ? (
                <section aria-label="Moderation Recovery" className={`${floatingGlassClasses} p-4`}>
                  <SocialModerationRecovery error={error} />
                </section>
              ) : null}
            </>
          )}
        </div>
      </div>

      {valid ? <SocialComposeButton initialTopic={displayTitle} /> : null}
    </div>
  );
}
