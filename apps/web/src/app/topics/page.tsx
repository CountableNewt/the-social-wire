"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { TopicPicks } from "@/components/TopicPicks";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { TopicArticleCard } from "@/components/EntryList/TopicArticleCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useSelectedAppView } from "@/hooks/useSelectedAppView";
import { selectedTopic } from "@/lib/articleTopics";
import { socialModerationScope } from "@/lib/socialQueryScope";
import { loadTopicArticles } from "@/lib/topicArticles";

export default function TopicsPage() {
  return <Suspense fallback={null}><TopicRoute /></Suspense>;
}

function TopicRoute() {
  const topic = selectedTopic(useSearchParams().get("topic"));
  const provider = useSelectedAppView();
  const { session } = useAuth();
  return <TopicReader key={JSON.stringify([session?.did, provider.appViewDid, topic.id])} topic={topic} />;
}

function TopicReader({ topic }: { topic: ReturnType<typeof selectedTopic> }) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const provider = useSelectedAppView();
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  function changeFilter(value: string) {
    setSearch("");
    setFilter(value);
  }
  const catalog = useBlueskySocialCatalog();
  const moderation = !catalog.isError && catalog.data?.moderation.userDid === session?.did
    ? catalog.data?.moderation : undefined;
  const articles = useQuery({
    queryKey: ["blueskySocial", session?.did, "topics", provider.appViewDid, topic.id, search,
      oauthSessionReloadSeq, socialModerationScope(moderation)],
    enabled: !!session && !!moderation,
    staleTime: 120_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || !moderation || oauth.did !== moderation.userDid) throw new Error("Sign in again to load articles.");
      return loadTopicArticles({ session: oauth, moderation, topic: topic.id, search, signal });
    },
  });
  const query = filter.trim().toLowerCase();
  const results = moderation ? articles.data?.filter(item =>
    search || !query || [item.title, item.description, new URL(item.url).hostname, ...item.sharers]
      .some(value => value.toLowerCase().includes(query))) : undefined;
  const busy = catalog.isFetching || articles.isFetching;
  function refresh() {
    if (!moderation) void catalog.refetch();
    else void articles.refetch();
  }

  return <div className="flex min-h-0 w-full flex-1 flex-col">
    <FeedHeader title={topic.label} subtitle={provider.label}>
      <Button variant="ghost" size="icon" aria-label="Refresh Articles" disabled={busy} onClick={refresh}>
        <RefreshCw className={busy ? "animate-spin" : ""} />
      </Button>
    </FeedHeader>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto my-2 flex w-[calc(100%-1rem)] max-w-2xl flex-col gap-3 pb-6">
        {(topic.id === "sports" || topic.id === "finance") &&
          <TopicPicks topic={topic.id} onFilter={changeFilter} />}
        <Input type="search" aria-label="Filter Articles" placeholder="Filter by headline, site, or handle"
          maxLength={100} value={filter} onChange={event => changeFilter(event.target.value)} />
        {(topic.id === "sports" || topic.id === "finance") && query &&
          <Button variant="outline" onClick={() => setSearch(search ? "" : filter.trim())}>
            {search ? "Back to Filtered Articles" : `Search ${provider.label} for More Articles`}
          </Button>}
        {catalog.isError || articles.isError ? <div role="alert" className="space-y-3 p-4 text-sm">
          <p>{catalog.isError ? "Couldn’t load moderation settings." : search ? `Search is unavailable on ${provider.label}. You can still filter the feed.` : `Couldn’t load ${topic.label} from ${provider.label}.`}</p>
          <Button variant="outline" disabled={busy} onClick={refresh}>Retry</Button>
        </div> : !results ? <p role="status">Loading articles…</p>
          : !results.length ? <p role="status" className="p-6 text-center text-muted-foreground">
            {query ? "No articles match your filter." : topic.id === "circle"
              ? "No recent links from people you follow." : "No recent articles to show."}
          </p> : null}
        {results?.map(item => <TopicArticleCard key={item.url} article={item} />)}
      </div>
    </div>
  </div>;
}
