"use client";

import { isValidDid, isValidHandle } from "@atproto/syntax";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { resolveActorDid } from "@/lib/forgeEmbed/forgeAtprotoHelpers";
import { streamplaceNodeOrigin } from "@/lib/livestream/streamplaceNode";

function ChatFrame({ url }: { url: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="relative flex min-h-48 flex-1">
      {!loaded && <p role="status" className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">Loading chat…</p>}
      <iframe
        src={url}
        title="Interactive Streamplace Chat"
        className="w-full flex-1 rounded-lg border-0"
        aria-busy={!loaded}
        onLoad={() => setLoaded(true)}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
      />
    </div>
  );
}

export function StreamViewerChat({ node, channel, onClose }: { node: string; channel: string; onClose?: () => void }) {
  let origin: string | undefined;
  try {
    origin = streamplaceNodeOrigin(node);
  } catch {
    // Invalid node addresses should never become frame or link destinations.
  }
  const did = isValidDid(channel) ? channel : undefined;
  const handle = isValidHandle(channel);
  const identity = useQuery({
    queryKey: ["stream-viewer", "chat-identity", channel],
    queryFn: ({ signal }) => resolveActorDid(channel, signal),
    enabled: !!origin && !did && handle,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const streamer = did ?? identity.data;
  const chatUrl = origin && streamer ? new URL(`/chat-popout/${encodeURIComponent(streamer)}?reverse=true`, origin).href : undefined;
  const fallbackUrl = chatUrl ?? (origin && handle ? new URL(`/${channel}`, origin).href : undefined);
  return (
    <section aria-label="Stream Chat" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="mr-auto text-sm font-semibold">Stream Chat</h2>
        {fallbackUrl && (
          <a href={fallbackUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-xs text-muted-foreground hover:underline">
            Open on Streamplace <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        )}
        {onClose && <Button variant="ghost" size="icon-sm" aria-label="Close Chat Panel" onClick={onClose}><X aria-hidden="true" /></Button>}
      </div>
      {chatUrl ? (
        <ChatFrame key={chatUrl} url={chatUrl} />
      ) : origin && handle && !identity.isError ? (
        <p role="status" className="text-sm text-muted-foreground">Finding this channel’s chat…</p>
      ) : (
        <div className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">Chat is unavailable for this channel.</p>
          {identity.isError && <Button size="sm" variant="outline" onClick={() => void identity.refetch()}>Retry Chat</Button>}
        </div>
      )}
    </section>
  );
}
