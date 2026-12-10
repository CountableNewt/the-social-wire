"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher image formats. */
import { useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { Check, Play, Star, UserRound } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useAtmoRsvpEmbed } from "@/hooks/useAtmoRsvpEmbed";
import type { AtmoRsvpEmbedMetadata, AtmoRsvpStatus } from "@/lib/atmoRsvpEmbedClient";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { liveEventPhase } from "@/lib/livePosts/atmoEventClient";
import { socialHttpsUrl } from "./socialUrls";
import { SocialFeedViewportContext } from "./SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";
import { atmoRsvpTicketTheme } from "./atmoRsvpTicketTheme";

const MAX_AVATARS = 3;
const STUB_WIDTH = 88;
const CORNER_CUT = "11px";
const PERFORATION_CUT = "8px";
const CLOCK_TICK_MS = 30_000;

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric" });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** A concave circular cut at `at`; layers intersect so every cut applies. */
const cut = (at: string, radius: string) => `radial-gradient(circle ${radius} at ${at}, transparent ${radius}, #000 calc(${radius} + 0.5px))`;
const perforationX = `${STUB_WIDTH + 1}px`;
const ticketMask = [
  cut("0 0", CORNER_CUT), cut("100% 0", CORNER_CUT), cut("0 100%", CORNER_CUT), cut("100% 100%", CORNER_CUT),
  cut(`${perforationX} 0`, PERFORATION_CUT), cut(`${perforationX} 100%`, PERFORATION_CUT),
].join(", ");
// Matching cuts on the image complete each seam notch as a half circle.
const heroMask = [cut("0 100%", CORNER_CUT), cut("100% 100%", CORNER_CUT)].join(", ");
const masked = (mask: string): CSSProperties => ({ maskImage: mask, WebkitMaskImage: mask, maskComposite: "intersect", WebkitMaskComposite: "source-in" });

/** atmo.rsvp event ticket with Going/Interested RSVP, live state and followed responders; falls back to the link card. */
export function SocialAtmoRsvpEmbed({ external, href, fallback }: {
  external: AppBskyEmbedExternal.ViewExternal; href: string; fallback: ReactNode;
}) {
  const viewport = useContext(SocialFeedViewportContext);
  const { data, viewerReady, rsvp } = useAtmoRsvpEmbed(href, true);
  // Event details arrive after the link card paints, so this boundary owns the height change.
  const bounded = (node: ReactNode) => viewport ? <SocialFeedViewportBoundary {...viewport}>{node}</SocialFeedViewportBoundary> : node;
  if (!data) return bounded(fallback);
  return bounded(<AtmoRsvpTicket data={data} viewerReady={viewerReady} href={href} thumb={socialHttpsUrl(external.thumb)} rsvp={rsvp} />);
}

function AtmoRsvpTicket({ data, href, thumb, rsvp, viewerReady }: {
  data: AtmoRsvpEmbedMetadata; viewerReady: boolean; href: string; thumb?: string; rsvp: ReturnType<typeof useAtmoRsvpEmbed>["rsvp"];
}) {
  const { session } = useAuth();
  const now = useClock();
  const theme = atmoRsvpTicketTheme(data.accentColor);
  const start = data.startsAt ? new Date(data.startsAt) : undefined, end = data.endsAt ? new Date(data.endsAt) : undefined;
  const phase = start ? liveEventPhase(data, now) : "upcoming";
  const live = phase === "current", ended = phase === "past";
  const status = data.viewer?.status;
  const watchUrl = live ? data.watchUrl : undefined;
  const followed = data.followedAttendees;
  const time = timeLabel(phase, start, end, now);
  const pill = "flex min-h-8 items-center justify-center gap-1.5 rounded-full px-2 text-[12.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60";
  const rsvpButton = (target: AtmoRsvpStatus, iconOnly = false) => {
    const active = status === target, label = target === "going" ? "Going" : "Interested", Icon = target === "going" ? Check : Star;
    const tone = active ? "bg-black/25 text-white ring-2 ring-inset ring-white" : target === "going" ? "bg-white hover:bg-white/90" : "bg-white/20 text-white ring-1 ring-inset ring-white/45 hover:bg-white/30";
    return <button key={target} type="button" aria-pressed={active} aria-label={iconOnly ? label : undefined} disabled={!session || !viewerReady || rsvp.isPending}
      onClick={() => rsvp.mutate(target)} className={`${pill} ${tone} ${iconOnly ? "w-9 flex-none" : "flex-1"}`}
      style={!active && target === "going" ? { color: theme.from } : undefined}>
      <Icon aria-hidden className={`size-3.5 ${active && target === "interested" ? "fill-current" : ""}`} strokeWidth={target === "going" ? 2.75 : 2} />
      {iconOnly ? null : label}
    </button>;
  };
  return <div className="flex flex-col gap-2">
    <div className={`overflow-hidden rounded-t-2xl ${ended ? "opacity-85 saturate-[.2]" : ""}`} style={ended ? undefined : { filter: `drop-shadow(0 8px 12px color-mix(in oklab, ${theme.from} 35%, transparent))` }}>
      {thumb ? <a href={href} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden data-social-feed-section={JSON.stringify([href, "preview-image"])}
        className="relative block aspect-[1.91/1] w-full bg-muted" style={masked(heroMask)}>
        <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" />
      </a> : null}
      <div data-social-feed-section={JSON.stringify([href, "preview-body"])} className="relative flex text-white"
        style={{ ...masked(ticketMask), backgroundImage: `linear-gradient(120deg, ${theme.from} 0%, ${theme.via} 55%, ${theme.to} 100%)` }}>
        <div className="flex flex-none flex-col items-center justify-center gap-1.5 bg-black/15 py-3" style={{ width: STUB_WIDTH }}>
          {start ? <div className="w-[58px] overflow-hidden rounded-[11px] bg-white text-center text-zinc-900 shadow-[0_4px_12px_-4px_rgba(0,0,0,.35)]">
            <div className="py-[3px] text-[10.5px] font-extrabold uppercase tracking-[.14em] text-white" style={{ backgroundImage: `linear-gradient(90deg, ${theme.deep}, ${theme.from})` }}>{monthFormat.format(start)}</div>
            <div className="pt-0.5 text-2xl font-extrabold leading-tight">{dayFormat.format(start)}</div>
            <div className="pb-1 text-[9.5px] font-bold uppercase tracking-[.08em] text-zinc-500">{weekdayFormat.format(start)}</div>
          </div> : null}
          {live
            ? <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-red-600"><LiveDot />LIVE</span>
            : start && !ended ? <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold">{hourLabel(start)}</span> : null}
        </div>
        <div aria-hidden className="w-0 self-stretch border-l-2 border-dashed border-white/50" />
        <div className={`flex min-w-0 flex-1 flex-col gap-1.5 px-3 pt-2.5 ${live ? "pb-4" : "pb-3"}`}>
          <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[.08em]">
            <span className={`inline-flex flex-none items-center gap-1 rounded-full px-[7px] py-0.5 ${ended ? "bg-white/20" : "bg-white"} ${live ? "text-red-600" : ""}`} style={!live && !ended ? { color: theme.from } : undefined}>
              {live ? <LiveDot /> : null}{badgeLabel(phase, start, now)}
            </span>
            <span className="truncate opacity-95">{placeLabel(data, watchUrl)}</span>
          </div>
          <a href={href} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[15px] font-bold leading-[1.22] hover:underline">{data.name}</a>
          <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs opacity-95">
            {time ? <span>{time}</span> : null}
            {time && followed.length ? <span aria-hidden className="opacity-60">•</span> : null}
            {followed.length ? <>
              <span className="flex flex-none">{followed.slice(0, MAX_AVATARS).map((person, index) => <Avatar key={person.did} person={person} first={index === 0} ring={theme.via} />)}</span>
              <span className="truncate">{ended ? `${followed.length} you follow went` : `${followed.length} you follow`}</span>
            </> : null}
          </div>
          {ended ? null : <div className="mt-0.5 flex gap-1.5" role="group" aria-label="RSVP">
            {watchUrl ? <>
              <a href={watchUrl} target="_blank" rel="noopener noreferrer" className={`${pill} flex-[1.5] bg-white text-red-600 hover:bg-white/90`}><Play aria-hidden className="size-3.5 fill-current" />Watch Live</a>
              {rsvpButton(status ?? "going", true)}
            </> : <>{rsvpButton("going")}{rsvpButton("interested")}</>}
          </div>}
        </div>
        {live && start && end ? <div aria-hidden className="absolute bottom-[5px] h-[3px] overflow-hidden rounded-full bg-white/25"
          style={{ left: STUB_WIDTH + 14, right: `calc(${CORNER_CUT} + 4px)` }}>
          <span className="block h-full rounded-full bg-white shadow-[0_0_8px_#fff]" style={{ width: `${progress(start, end, now) * 100}%` }} />
        </div> : null}
      </div>
    </div>
    {rsvp.isError ? <p role="alert" className="text-xs text-destructive">{rsvpErrorMessage(rsvp.error)}</p> : null}
  </div>;
}

function LiveDot() {
  return <span aria-hidden className="relative flex size-1.5">
    <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-600 opacity-75 motion-reduce:animate-none" />
    <span className="relative inline-flex size-1.5 rounded-full bg-red-600" />
  </span>;
}

function Avatar({ person, first, ring }: { person: AtmoRsvpEmbedMetadata["followedAttendees"][number]; first: boolean; ring: string }) {
  const className = `size-[18px] rounded-full ${first ? "" : "-ml-[5px]"}`;
  const style = { boxShadow: `0 0 0 1.5px color-mix(in oklab, ${ring} 80%, #000)` };
  const label = person.displayName ?? "Followed attendee";
  return person.avatarUrl
    ? <img src={person.avatarUrl} alt={label} title={person.displayName} loading="lazy" referrerPolicy="no-referrer" className={`${className} bg-white/30 object-cover`} style={style} />
    : <span role="img" aria-label={label} title={person.displayName} className={`${className} flex items-center justify-center bg-white/30`} style={style}><UserRound aria-hidden className="size-2.5" /></span>;
}

/** Re-renders periodically so countdowns, live state and progress stay current. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function hourLabel(date: Date): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", ...(date.getMinutes() ? { minute: "2-digit" } : {}) }).format(date);
}

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000)), hours = Math.floor(minutes / 60);
  return hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ""}` : `${minutes}m`;
}

function badgeLabel(phase: ReturnType<typeof liveEventPhase>, start: Date | undefined, now: number): string {
  if (phase === "current") return start ? `Live · ${duration(now - start.getTime())}` : "Live";
  if (phase === "past") return "Ended";
  if (!start) return "Upcoming";
  const ms = start.getTime() - now, minutes = Math.round(ms / 60_000), hours = Math.round(ms / 3_600_000);
  const text = minutes < 60 ? relative.format(Math.max(1, minutes), "minute") : hours < 24 ? relative.format(hours, "hour") : relative.format(Math.round(ms / 86_400_000), "day");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function timeLabel(phase: ReturnType<typeof liveEventPhase>, start: Date | undefined, end: Date | undefined, now: number): string | undefined {
  if (!start || phase === "past") return undefined;
  if (phase === "current") return end ? `${duration(end.getTime() - now)} left` : undefined;
  if (!end) return hourLabel(start);
  const minutes = start.getMinutes() || end.getMinutes() ? { minute: "2-digit" as const } : {};
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", ...minutes }).formatRange(start, end);
}

function placeLabel(data: AtmoRsvpEmbedMetadata, watchUrl: string | undefined): string {
  if (watchUrl) return new URL(watchUrl).hostname;
  if (data.mode === "inperson") return data.location ?? "In Person";
  if (data.mode === "hybrid") return "Hybrid";
  return data.mode === "virtual" ? "Online" : data.location ?? "";
}

function progress(start: Date, end: Date, now: number): number {
  const total = end.getTime() - start.getTime();
  return total > 0 ? Math.min(1, Math.max(0, (now - start.getTime()) / total)) : 0;
}

function rsvpErrorMessage(error: unknown): string {
  const message = socialErrorMessage(error);
  return message === "This social feed could not be loaded. Please retry." ? "Unable to update your RSVP. Please retry." : message;
}
