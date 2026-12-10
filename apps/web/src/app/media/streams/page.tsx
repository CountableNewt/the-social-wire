"use client";

import { RefreshCw } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { StreamPreviewCard } from "@/components/media/StreamPreviewCard";
import { Button } from "@/components/ui/button";
import { useLiveStreams } from "@/hooks/useLiveStreams";

export default function StreamsPage() {
  const directory = useLiveStreams();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FeedHeader title="Streams" subtitle="Media">
        <Button aria-label="Refresh Streams" variant="ghost" size="icon" disabled={directory.isFetching} onClick={() => void directory.refetch()}>
          <RefreshCw aria-hidden="true" />
        </Button>
      </FeedHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 p-3 sm:p-4">
          {directory.isPending && <p role="status">Loading live streams…</p>}
          {directory.isError && <p role="alert">Couldn’t refresh the live streams. Try Refresh Streams.</p>}
          {directory.isSuccess && !directory.data.length && <p>No streams are live right now.</p>}
          {directory.data?.map(channel => <StreamPreviewCard key={channel.did} channel={channel} live />)}
        </div>
      </div>
    </div>
  );
}
