"use client";

import type { ForgeLanguageShare } from "@/lib/forgeEmbed/forgeEmbedTypes";

const MAX_NAMED_LANGUAGES = 5;
const MINOR_LANGUAGE_THRESHOLD = 1;

const LANGUAGE_COLORS: Record<string, string> = {
  astro: "#ff5a03",
  bash: "#89e051",
  c: "#555555",
  "c#": "#178600",
  "c++": "#f34b7d",
  clojure: "#db5855",
  css: "#663399",
  dart: "#00b4ab",
  docker: "#384d54",
  dockerfile: "#384d54",
  elixir: "#6e4a7e",
  erlang: "#b83998",
  gleam: "#ffaff3",
  go: "#00add8",
  haskell: "#5e5086",
  html: "#e34c26",
  java: "#b07219",
  javascript: "#f1e05a",
  json: "#8b949e",
  julia: "#a270ba",
  kotlin: "#a97bff",
  lua: "#4b6fd8",
  makefile: "#427819",
  markdown: "#083fa1",
  nix: "#7e7eff",
  "objective-c": "#438eff",
  ocaml: "#ef7a08",
  php: "#4f5d95",
  python: "#3572a5",
  r: "#198ce7",
  ruby: "#701516",
  rust: "#dea584",
  scala: "#c22d40",
  scss: "#c6538c",
  shell: "#89e051",
  sql: "#e38c00",
  svelte: "#ff3e00",
  swift: "#f05138",
  toml: "#9c4221",
  typescript: "#3178c6",
  vue: "#41b883",
  yaml: "#cb171e",
  zig: "#ec915c",
  zsh: "#89e051",
};

const FALLBACK_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#84cc16",
];

function resolveLanguageColor(language: ForgeLanguageShare): string {
  const key = language.name.trim().toLowerCase();
  if (key === "other") return "var(--muted-foreground)";
  if (language.color) return language.color;
  const known = LANGUAGE_COLORS[key];
  if (known) return known;
  let hash = 0;
  for (let index = 0; index < key.length; index++) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}

function formatLanguagePercentage(percentage: number): string {
  if (percentage >= 99.95) return "100%";
  if (percentage < 0.1) return "<0.1%";
  const rounded = Math.round(percentage * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

type LanguageSegment = {
  name: string;
  percentage: number;
  widthPct: number;
  label: string;
  color: string;
};

export function summarizeLanguageSegments(languages: ForgeLanguageShare[]): LanguageSegment[] {
  const named: ForgeLanguageShare[] = [];
  let otherTotal = 0;

  for (const lang of languages) {
    if (!Number.isFinite(lang.percentage) || lang.percentage <= 0) continue;
    if (lang.name.trim().toLowerCase() === "other") {
      otherTotal += lang.percentage;
    } else {
      named.push(lang);
    }
  }

  if (named.length === 0 && otherTotal <= 0) return [];

  const major = named.filter(lang => lang.percentage >= MINOR_LANGUAGE_THRESHOLD);
  const minor = named.filter(lang => lang.percentage < MINOR_LANGUAGE_THRESHOLD);

  let visible: ForgeLanguageShare[];
  let rolledOther = otherTotal;

  if (named.length > MAX_NAMED_LANGUAGES) {
    visible = (major.length > 0 ? major : named).slice(0, MAX_NAMED_LANGUAGES);
    const visibleSet = new Set(visible);
    for (const lang of named) {
      if (!visibleSet.has(lang)) rolledOther += lang.percentage;
    }
  } else if (major.length > 0 && (minor.length >= 2 || (minor.length > 0 && otherTotal > 0))) {
    visible = major;
    for (const lang of minor) rolledOther += lang.percentage;
  } else {
    visible = named;
  }

  const combined: ForgeLanguageShare[] =
    rolledOther > 0
      ? [...visible, { name: "Other", percentage: Math.round(rolledOther * 100) / 100 }]
      : visible;

  const totalPct = combined.reduce((sum, item) => sum + item.percentage, 0);
  if (totalPct <= 0) return [];

  return combined.map(item => ({
    name: item.name,
    percentage: item.percentage,
    widthPct: (item.percentage / totalPct) * 100,
    label: formatLanguagePercentage(item.percentage),
    color: resolveLanguageColor(item),
  }));
}

export function ForgeLanguageBar({ languages }: { languages: ForgeLanguageShare[] }) {
  const segments = summarizeLanguageSegments(languages);
  if (segments.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 pt-0.5">
      <div
        aria-hidden="true"
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-muted/80"
      >
        {segments.map(segment => (
          <span
            key={segment.name}
            title={`${segment.name} ${segment.label}`}
            className="h-full min-w-[3px] first:rounded-l-full last:rounded-r-full"
            style={{
              width: `${segment.widthPct}%`,
              backgroundColor: segment.color,
            }}
          />
        ))}
      </div>

      <ul
        aria-label="Language breakdown"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] leading-tight"
      >
        {segments.map(segment => (
          <li key={segment.name} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: segment.color }}
            />
            <span className="font-medium text-foreground">{segment.name}</span>
            <span className="tabular-nums text-muted-foreground">{segment.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
