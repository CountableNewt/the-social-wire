import type { CSSProperties } from "react";
import { BookOpen, ExternalLink, Newspaper } from "lucide-react";

const FOLIO_PREVIEW_THEME = {
  "--stansite-accent": "var(--primary)",
  "--stansite-accent-fg": "var(--primary-foreground)",
  "--stansite-bg": "var(--card)",
  "--stansite-fg": "var(--card-foreground)",
  "--stansite-heading-font": "var(--app-font-family)",
  "--stansite-body-font": "var(--app-font-family)",
} as CSSProperties;

export function LandingPublicationFolioCard() {
  return (
    <div
      aria-hidden="true"
      style={FOLIO_PREVIEW_THEME}
      className="stansite-folio my-auto flex flex-col gap-2 overflow-hidden rounded-[18px] p-2"
    >
      <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-6.5 shrink-0 items-center justify-center rounded-md bg-current/15 ring-1 ring-current/25">
            <Newspaper className="size-3.5 shrink-0" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-xs font-bold leading-tight">
              Sunday Notes
            </span>
            <span className="truncate text-[10.5px] leading-tight opacity-80">
              sundaynotes.leaflet.pub
            </span>
          </div>
        </div>
        <span className="stansite-btn-on-accent inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold">
          <ExternalLink className="size-3 shrink-0" />
          View Publication
        </span>
      </div>

      <div className="stansite-sheet overflow-hidden rounded-xl">
        <div className="space-y-1.5 px-4 py-3.5">
          <p className="stansite-title text-base font-bold leading-snug tracking-tight">
            Long-Form Writing With Its Own Look
          </p>
          <p className="stansite-excerpt text-xs leading-relaxed">
            Essays from Leaflet, pckt, and Offprint keep each publisher’s colors,
            clean excerpts, and quick save controls right inside your feed.
          </p>
        </div>

        <div className="stansite-dock flex items-center justify-between gap-2 px-3.5 py-2.5">
          <span className="stansite-btn-accent inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold">
            <BookOpen className="size-3.5 shrink-0" />
            Open Article
          </span>
          <span className="text-xs font-semibold opacity-70">Save</span>
        </div>
      </div>
    </div>
  );
}
