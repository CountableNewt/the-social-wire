"use client";
/* eslint-disable @next/next/no-img-element -- Preserve original stream thumbnail formats. */
import { useState } from "react";
import { ArrowUpRight, Eye, MoreHorizontal, PictureInPicture2, Play, Radio } from "lucide-react";
import { useStreamPlayer } from "./StreamPlayerProvider";
import { StreamDuration } from "./StreamDuration";
import { Avatar } from "@/components/shared/Avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { StreamPreviewChannel } from "@/lib/livestream/streamplaceDirectory";

export function StreamPreviewCard({ channel, live = false, embedded = false, description, href }: {
  channel: StreamPreviewChannel;
  live?: boolean;
  embedded?: boolean;
  description?: string;
  href?: string;
}) {
  const { watchStream } = useStreamPlayer();
  const [failedPoster, setFailedPoster] = useState<string>();
  const identity = channel.handle.startsWith("did:") ? channel.handle : `@${channel.handle}`;
  const name = channel.displayName || channel.handle;
  const channelUrl = href ?? `https://stream.place/${encodeURIComponent(channel.handle)}`;
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" />} aria-label={`More Stream Actions for ${identity}`} onClick={event => event.stopPropagation()}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
        <DropdownMenuItem onClick={() => watchStream(channel)}><Play aria-hidden="true" />Watch Stream</DropdownMenuItem>
        <DropdownMenuItem onClick={() => watchStream(channel, "mini")}><PictureInPicture2 aria-hidden="true" />Watch in Mini Player</DropdownMenuItem>
        <DropdownMenuItem render={<a href={channelUrl} target="_blank" rel="noopener noreferrer" />}><ArrowUpRight aria-hidden="true" />Open on Streamplace</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const topics = [...new Set([channel.activity, ...(channel.tags ?? [])].filter(Boolean))];
  return (
    <div className={embedded ? "overflow-hidden rounded-xl border" : "min-w-0 rounded-2xl border bg-card p-4 text-card-foreground"}>
      {!embedded && <div className="mb-3 flex items-center justify-between gap-3">
        <a href={channelUrl} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-2.5 hover:underline">
          <Avatar src={channel.avatar} alt={name} size={36} className="shrink-0" />
          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{name}</span><span className="block truncate text-xs text-muted-foreground">{identity}</span></span>
        </a>
        {menu}
      </div>}
      <button
        type="button"
        aria-label={`Watch Stream from ${identity}`}
        onClick={event => { event.stopPropagation(); watchStream(channel); }}
        className={`group relative flex aspect-video w-full items-center justify-center overflow-hidden bg-zinc-900 text-white focus-visible:outline-offset-[-3px] ${embedded ? "" : "rounded-xl"}`}
      >
        {channel.poster && failedPoster !== channel.poster && <img src={channel.poster} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedPoster(channel.poster)} className="absolute inset-0 size-full object-cover" />}
        <span className="absolute left-3 top-3 inline-flex items-center gap-2 rounded bg-black/75 px-2 py-1 text-xs font-semibold">
          {live ? <><span className="size-2 rounded-full bg-red-500" />Live</> : <><Radio size={14} aria-hidden="true" />Streamplace</>}
          {live && channel.startedAt && <StreamDuration startedAt={channel.startedAt} />}
        </span>
        {live && channel.viewers !== undefined && <span aria-label={`${channel.viewers} viewers`} className="absolute right-3 top-3 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-xs"><Eye size={14} aria-hidden="true" />{channel.viewers.toLocaleString()}</span>}
        <span className="relative inline-flex size-12 items-center justify-center rounded-full border border-white/50 bg-black/65 transition-colors group-hover:bg-black/85"><Play aria-hidden="true" className="ml-0.5 size-5 fill-current" /></span>
      </button>
      <div className={`flex items-start justify-between gap-2 ${embedded ? "p-3" : "pt-3"}`}>
        <div className="min-w-0">
          <p className="break-words text-base font-semibold">{channel.title}</p>
          {description && <p className="line-clamp-2 text-sm text-muted-foreground">{description}</p>}
          {!embedded && <p className="mt-1 text-xs text-muted-foreground">{["Streamplace", ...topics].join(" · ")}</p>}
          {embedded && topics.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{topics.map(topic => <span key={topic} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{topic}</span>)}</div>}
        </div>
        {embedded && menu}
      </div>
    </div>
  );
}
