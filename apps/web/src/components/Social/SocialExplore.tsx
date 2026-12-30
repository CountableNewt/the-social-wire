"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { SocialModerationRecovery } from "./SocialModerationRecovery";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { moderateProfile } from "@atproto/api";
import { useQueryClient } from "@tanstack/react-query";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useKeyboardShortcutHandlers } from "@/contexts/KeyboardShortcutsContext";
import { useAuth } from "@/hooks/useAuth";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useSocialExplore } from "@/hooks/useSocialDiscovery";
import { useEuroskyTopicSearch } from "@/hooks/useEuroskyTopics";
import { socialTopicHref } from "@/lib/euroskyTopics/topicTag";
import { socialDiscoveryErrorMessage } from "@/lib/blueskySocialDiscoveryClient";
import { InteractiveSocialPost } from "./InteractiveSocialPost";
import { SocialExploreDiscovery } from "./SocialExploreDiscovery";
import { SocialTimelineSkeleton } from "./SocialTimelineSkeleton";
import { moderateSocialPost } from "./socialModeration";
import { SocialExplorePersonCard } from "./SocialExplorePersonCard";

export function SocialExplore() {
  const { session } = useAuth();
  const params = useSearchParams();
  return <SocialExploreViewer key={`${session?.did ?? "signed-out"}:${params?.get("q") ?? ""}`} />;
}

function SocialExploreViewer() {
  const terms = useSocialTerminology();
  const { session } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const urlQuery = (params?.get("q") ?? "").slice(0, 500);
  const [draft, setDraft] = useState(urlQuery);
  const [query, setQuery] = useState(urlQuery);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useKeyboardShortcutHandlers({
    focusSearch: () => {
      if (!searchInputRef.current) return false;
      searchInputRef.current.focus();
      searchInputRef.current.select();
      return true;
    },
  });
  function search(value: string) {
    setQuery(value);
    const next = new URLSearchParams(params?.toString());
    if (value) next.set("q", value); else next.delete("q");
    next.delete("type");
    router.replace(`/social/explore${next.size ? `?${next}` : ""}`, { scroll: false });
  }
  const catalog = useBlueskySocialCatalog();
  const availableModeration = catalog.data?.moderation;
  const moderation = !catalog.isError && availableModeration?.userDid === session?.did ? availableModeration : undefined;
  const postResults = useSocialExplore(query, "posts", query ? moderation : undefined);
  const peopleResults = useSocialExplore(query, "people", moderation);
  const topicResults = useEuroskyTopicSearch(query, !!query, 8);
  const queryClient = useQueryClient();
  const error = catalog.isError ? socialDiscoveryErrorMessage(catalog.error, "Explore") : undefined;
  const seen = new Set<string>();
  const posts = moderation ? (postResults.data?.pages.flatMap(page => page.posts) ?? []).filter(post => {
    if (seen.has(post.uri) || moderateSocialPost(post, moderation).ui("contentList").filter) return false;
    seen.add(post.uri); return true;
  }) : [];
  const actors = moderation ? (peopleResults.data?.pages.flatMap(page => page.actors) ?? []).filter(actor => {
    const decision = moderateProfile(actor, moderation).ui("profileList");
    if (seen.has(actor.did) || decision.filter || decision.blur) return false;
    seen.add(actor.did); return true;
  }) : [];
  async function refresh() {
    const settings = await catalog.refetch();
    if (!settings.isError && session) await queryClient.invalidateQueries({ queryKey: ["blueskySocial", session.did, "explore"] });
  }

  function renderResults(kind: "posts" | "people") {
    const results = kind === "posts" ? postResults : peopleResults;
    const title = kind === "posts" ? terms.posts : query ? "People" : "Suggested People";
    const resultError = results.isError ? socialDiscoveryErrorMessage(results.error, "Explore") : undefined;
    const count = kind === "posts" ? posts.length : actors.length;
    return <section aria-label={title} className={`${floatingGlassClasses} flex flex-col gap-4 p-3 sm:p-4`}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {!moderation || results.isPending ? <SocialTimelineSkeleton /> : <>
        {kind === "posts" ? posts.map(post => <InteractiveSocialPost key={post.uri} item={{ post }} moderation={moderation} />)
          : actors.map(actor => <SocialExplorePersonCard key={actor.did} actor={actor} moderation={moderation} returnTo={`/social/explore${params?.toString() ? `?${params.toString()}` : ""}`} />)}
        {resultError ? <div role="alert" className="flex flex-col items-start gap-3 py-4">
          <p className="text-sm text-muted-foreground">{resultError}</p>
          <Button variant="outline" onClick={() => { void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch()); }}>Retry {title}</Button>
        </div> : <>
          {!count ? <p className="py-8 text-center text-sm text-muted-foreground">{query ? `No matching ${kind === "posts" ? terms.posts : kind} to show.` : "No suggestions to show right now."}</p> : null}
          {results.hasNextPage ? <Button variant="outline" disabled={results.isFetchingNextPage} onClick={() => { void results.fetchNextPage(); }}>{results.isFetchingNextPage ? "Loading…" : `Load More ${title}`}</Button> : null}
        </>}
      </>}
    </section>;
  }

  return <div className="flex min-h-0 w-full flex-1 flex-col">
    <FeedHeader title="Explore" subtitle="Social" />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" key={session?.did}>
      <div className="mx-auto my-2 flex w-[calc(100%-1rem)] max-w-2xl flex-col gap-4">
        <section aria-label="Search" className={`${floatingGlassClasses} flex flex-col gap-4 p-3 sm:p-4`}>
          <h2 className="text-lg font-semibold">Search</h2>
          <form className="flex gap-2" onSubmit={event => { event.preventDefault(); search(draft.trim()); }}>
            <Input ref={searchInputRef} aria-label="Search Bluesky" placeholder={`Search ${terms.posts} and People`} value={draft} maxLength={500} onChange={event => setDraft(event.target.value)} />
            <Button type="submit">Search</Button>
          </form>
        </section>
        <SocialExploreDiscovery moderation={moderation} savedFeeds={catalog.data?.feeds ?? []} enabled={!query} search={value => { setDraft(value); search(value); }} />
        {query ? (
          <section aria-label="Topics" className={`${floatingGlassClasses} flex flex-col gap-3 p-3 sm:p-4`}>
            <h2 className="text-lg font-semibold">Topics</h2>
            {topicResults.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">Searching topics…</p>
            ) : topicResults.isError ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="text-sm text-muted-foreground">Could not search topics right now.</p>
                <Button variant="outline" onClick={() => { void topicResults.refetch(); }}>Retry Topics</Button>
              </div>
            ) : (topicResults.data?.length ?? 0) > 0 ? (
              <ul aria-label="Matching Topics" className="flex flex-col divide-y divide-border">
                {topicResults.data!.map(topic => (
                  <li key={topic.topic} className="py-1">
                    <Link
                      href={socialTopicHref(topic.displayName)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="truncate font-medium">{topic.displayName}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {topic.postCount.toLocaleString()} {topic.postCount === 1 ? "post" : "posts"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                <span>No matching topics yet.</span>
                <Link className="text-foreground underline underline-offset-4" href={socialTopicHref(query)}>
                  Open “{query}”
                </Link>
              </div>
            )}
          </section>
        ) : null}
        {error ? <section aria-label="Explore Unavailable" className={`${floatingGlassClasses} p-3 sm:p-4`}>
          <div role="alert" className="flex flex-col items-start gap-3 py-4">
            <h2 className="text-lg font-semibold">Explore Unavailable</h2><p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" onClick={() => { void refresh(); }}>Retry</Button>
          </div>
        </section> : <>
          {renderResults("people")}
          {query ? renderResults("posts") : null}
        </>}
        {error?.includes("moderation settings") ? <section aria-label="Moderation Recovery" className={`${floatingGlassClasses} p-3 sm:p-4`}><SocialModerationRecovery error={error} /></section> : null}
      </div>
    </div>
  </div>;
}
