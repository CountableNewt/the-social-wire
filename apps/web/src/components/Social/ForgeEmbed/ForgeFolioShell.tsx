"use client";

import type { CSSProperties, ReactNode } from "react";
import { ExternalLink } from "lucide-react";

export type ForgeFolioTone = "primary" | "emerald" | "sky" | "teal" | "slate";

const TONE_VALUES: Record<ForgeFolioTone, string> = {
  primary: "var(--primary)",
  emerald: "oklch(0.58 0.16 155)",
  sky: "oklch(0.58 0.16 245)",
  teal: "oklch(0.56 0.14 190)",
  slate: "oklch(0.55 0.03 260)",
};

export function ForgeFolioShell({
  ariaLabel,
  anchorUrl,
  tone = "primary",
  mark,
  headerTitle,
  headerSubtitle,
  headerHref,
  headerRight,
  dockLeft,
  ctaLabel,
  ctaHref,
  children,
}: {
  ariaLabel: string;
  anchorUrl: string;
  tone?: ForgeFolioTone;
  mark: ReactNode;
  headerTitle: string;
  headerSubtitle: string;
  headerHref?: string;
  headerRight?: ReactNode;
  dockLeft?: ReactNode;
  ctaLabel: string;
  ctaHref: string;
  children: ReactNode;
}) {
  const style = { "--forge-tone": TONE_VALUES[tone] } as CSSProperties;
  const brandContent = (
    <>
      <span className="forge-folio-mark flex size-6.5 shrink-0 items-center justify-center rounded-lg">
        {mark}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[12.5px] font-bold leading-tight text-foreground">
          {headerTitle}
        </span>
        <span className="truncate font-mono text-[11px] leading-tight text-muted-foreground">
          {headerSubtitle}
        </span>
      </span>
    </>
  );

  return (
    <section
      aria-label={ariaLabel}
      style={style}
      className="forge-folio flex flex-col gap-2 overflow-hidden rounded-[18px] p-2"
      onClick={event => event.stopPropagation()}
    >
      <div
        data-social-feed-section={JSON.stringify([anchorUrl, "preview-header"])}
        className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-1.5 pt-0.5"
      >
        {headerHref ? (
          <a
            href={headerHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-w-36 flex-1 items-center gap-2 rounded-md hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {brandContent}
          </a>
        ) : (
          <div className="flex min-w-36 flex-1 items-center gap-2">{brandContent}</div>
        )}
        {headerRight ? <div className="ml-auto flex max-w-full shrink-0 items-center gap-1.5">{headerRight}</div> : null}
      </div>

      <div className="forge-sheet overflow-hidden rounded-xl">
        <div
          data-social-feed-section={JSON.stringify([anchorUrl, "preview-body"])}
          className="flex flex-col gap-2.5 px-4 py-3.5"
        >
          {children}
        </div>

        <div
          data-social-feed-section={JSON.stringify([anchorUrl, "preview-actions"])}
          className="forge-dock flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {dockLeft}
          </div>
          <a
            href={ctaHref}
            target="_blank"
            rel="noopener noreferrer"
            className="forge-btn-primary inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            {ctaLabel}
          </a>
        </div>
      </div>
    </section>
  );
}
