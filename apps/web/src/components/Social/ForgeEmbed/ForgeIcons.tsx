"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { ForgeProvider } from "@/lib/forgeEmbed/forgeEmbedTypes";

export function TangledKnotMark({ className = "size-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M8 8a4 4 0 1 1 8 0c0 4-8 4-8 8a4 4 0 1 0 8 0" />
      <circle cx="12" cy="12" r="9" opacity="0.32" />
    </svg>
  );
}

export function KnotlessMark({ className = "size-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="6.5" cy="7.5" r="3" />
      <circle cx="17.5" cy="7.5" r="3" />
      <circle cx="12" cy="17.5" r="3" />
      <path d="M8.7 9.6 10.6 14.8" />
      <path d="M15.3 9.6 13.4 14.8" />
    </svg>
  );
}

export function ForgeProviderMark({
  provider,
  className = "size-3.5 shrink-0",
}: {
  provider: ForgeProvider;
  className?: string;
}) {
  return provider === "tangled" ? (
    <TangledKnotMark className={className} />
  ) : (
    <KnotlessMark className={className} />
  );
}

export function providerDisplayName(provider: ForgeProvider): string {
  return provider === "tangled" ? "Tangled" : "Knotless";
}

export function ForgeCopyButton({
  value,
  label,
  compact = false,
}: {
  value: string;
  label: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 rounded-full border border-border bg-card font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring ${
        compact ? "min-h-7 px-2.5 text-[11px]" : "min-h-8 px-3 text-xs"
      }`}
    >
      {copied ? (
        <>
          <Check aria-hidden="true" className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
        </>
      ) : (
        <>
          <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export function formatRelativeDate(iso?: string): string | undefined {
  if (!iso) return undefined;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return undefined;
  const diffSec = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(
    new Date(time),
  );
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 100 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}
