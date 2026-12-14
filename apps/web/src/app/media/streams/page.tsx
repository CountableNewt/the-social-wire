"use client";

import { RefreshCw } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { StreamPreviewCard } from "@/components/media/StreamPreviewCard";
import { Button } from "@/components/ui/button";
import { useStreamFollows } from "@/hooks/useStreamFollows";
import { useLiveStreams } from "@/hooks/useLiveStreams";

export default function StreamsPage() {
  const directory = useLiveStreams();
  const channels = directory.data ?? [];
  const { did, checking, relationships } = useStreamFollows(channels);
  const followed = relationships.data;
  const subscribed = channels.filter(channel => followed?.has(channel.did));
  const discover = channels.filter(channel => !followed?.has(channel.did));
  const refresh = () => {
    void directory.refetch();
    if (relationships.isEnabled) void relationships.refetch();
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FeedHeader title="Streams" subtitle="Media">
        <Button aria-label="Refresh Streams" variant="ghost" size="icon" disabled={directory.isFetching || relationships.isFetching} onClick={refresh}>
          <RefreshCw aria-hidden="true" />
        </Button>
      </FeedHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 p-3 sm:p-4">
          {directory.isPending && <p role="status">Loading live streams…</p>}
          {directory.isError && <p role="alert">Couldn’t refresh the live streams. Try Refresh Streams.</p>}
          {directory.isSuccess && !directory.data.length && <p>No streams are live right now.</p>}
          {checking && <p role="status">Checking who you follow…</p>}
          {relationships.isError && <p role="alert">Couldn’t refresh follow status. Try Refresh Streams.</p>}
          {!!channels.length && !checking && (relationships.isError && !followed
            ? channels.map(channel => <StreamPreviewCard key={channel.did} channel={channel} live />)
            : <>
              <section aria-labelledby="streams-subscribed" className="flex flex-col gap-3">
                <h2 id="streams-subscribed" className="font-semibold">Subscribed</h2>
                {subscribed.length === 0 && <p className="text-sm text-muted-foreground">
                  {did ? "Nobody you follow is live right now." : "Sign in to see streams from people you follow."}
                </p>}
                {subscribed.map(channel => <StreamPreviewCard key={channel.did} channel={channel} live />)}
              </section>
              <section aria-labelledby="streams-discover" className="mt-2 flex flex-col gap-3 border-t pt-5">
                <h2 id="streams-discover" className="font-semibold">Discover</h2>
                {discover.length === 0 && <p className="text-sm text-muted-foreground">No other streams are live right now.</p>}
                {discover.map(channel => <StreamPreviewCard key={channel.did} channel={channel} live />)}
              </section>
            </>)}
        </div>
      </div>
    </div>
  );
}
