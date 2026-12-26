"use client";

import { useState } from "react";
import type { LibraryShow } from "@/hooks/usePodcastLibrary";
import { podcastNotesExcerpt } from "@/lib/podcasts/showNotes";
import type { PodcastShow } from "@/lib/podcasts/types";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastUnsubscribeDialog } from "./PodcastUnsubscribeDialog";

export function PodcastShowHeader({ item, show, onRemoved }: {
  item: LibraryShow;
  show?: PodcastShow;
  onRemoved: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const description = podcastNotesExcerpt(show?.description ?? "");
  const title = show?.title ?? item.subscription.title;
  return <header className="flex flex-col gap-4 border-b pb-5">
    <div className="flex items-start gap-4">
      <PodcastArtwork src={show?.artworkUrl ?? item.subscription.artworkUrl} alt={title} className="size-24 rounded-xl shadow-sm @min-[36rem]/podcasts:size-32" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-xs font-medium text-muted-foreground">{item.subscription.kind === "private" ? "Private Podcast" : show?.sourceKind === "atproto" ? "ATProto Podcast" : "Podcast"}</p>
        <h2 className="text-xl font-bold tracking-tight [overflow-wrap:anywhere]">{title}</h2>
        <PodcastUnsubscribeDialog item={item} onRemoved={onRemoved} />
      </div>
    </div>
    {description && <div className="text-sm leading-relaxed [overflow-wrap:anywhere]">
      <p>{expanded || description.length <= 360 ? description : description.slice(0, 360).trimEnd() + "…"}</p>
      {description.length > 360 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-1 font-medium text-primary hover:underline">{expanded ? "Show Less" : "Show More"}</button>}
    </div>}
    {!!show?.hosts.length && <ul aria-label="People" className="flex flex-wrap gap-x-5 gap-y-3">
      {show.hosts.map((person, index) => {
        const name = <span className="text-sm font-medium [overflow-wrap:anywhere]">{person.name}</span>;
        return <li key={index} className="flex min-w-0 items-center gap-2">
          {person.imageUrl && /^https:\/\//i.test(person.imageUrl) && <PodcastArtwork src={person.imageUrl} className="size-9 rounded-full" />}
          <div className="flex min-w-0 flex-col">
            {person.url && /^https:\/\//i.test(person.url) ? <a href={person.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{name}</a> : name}
            <span className="text-xs text-muted-foreground capitalize">{person.role || "Host"}</span>
          </div>
        </li>;
      })}
    </ul>}
  </header>;
}
