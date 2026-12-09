import type { CSSProperties } from "react";
import type { StandardSiteTheme } from "@/lib/standardSiteEmbedClient";

export interface PublicationFontSpec {
  stack: string;
  googleFamily?: string;
}

const DARK_FALLBACK_TEXT = "#111827";
const LIGHT_FALLBACK_TEXT = "#ffffff";
const MIN_CONTRAST_RATIO = 4.5;

const ALLOWLISTED_FONTS: Record<string, PublicationFontSpec> = {
  lora: { stack: '"Lora", Georgia, Cambria, "Times New Roman", serif', googleFamily: "Lora:wght@400;600;700" },
  montserrat: { stack: '"Montserrat", system-ui, -apple-system, sans-serif', googleFamily: "Montserrat:wght@500;700" },
  "source sans 3": { stack: '"Source Sans 3", system-ui, -apple-system, sans-serif', googleFamily: "Source+Sans+3:wght@400;600;700" },
  "source sans pro": { stack: '"Source Sans 3", system-ui, -apple-system, sans-serif', googleFamily: "Source+Sans+3:wght@400;600;700" },
  "atkinson hyperlegible next": { stack: '"Atkinson Hyperlegible Next", system-ui, -apple-system, sans-serif', googleFamily: "Atkinson+Hyperlegible+Next:wght@400;600;700" },
  "atkinson hyperlegible": { stack: '"Atkinson Hyperlegible Next", system-ui, -apple-system, sans-serif', googleFamily: "Atkinson+Hyperlegible+Next:wght@400;600;700" },
  "sometype mono": { stack: '"Sometype Mono", ui-monospace, "SF Mono", Menlo, monospace', googleFamily: "Sometype+Mono:wght@400;600;700" },
  newsreader: { stack: '"Newsreader", Georgia, Cambria, serif', googleFamily: "Newsreader:opsz,wght@6..72,400;6..72,600;6..72,700" },
  "playfair display": { stack: '"Playfair Display", Georgia, serif', googleFamily: "Playfair+Display:wght@500;700" },
  merriweather: { stack: '"Merriweather", Georgia, serif', googleFamily: "Merriweather:wght@400;700" },
  inter: { stack: '"Inter", system-ui, -apple-system, sans-serif', googleFamily: "Inter:wght@400;600;700" },
  "instrument serif": { stack: '"Instrument Serif", Georgia, serif', googleFamily: "Instrument+Serif:wght@400" },
  "ibm plex sans": { stack: '"IBM Plex Sans", system-ui, sans-serif', googleFamily: "IBM+Plex+Sans:wght@400;600;700" },
  "ibm plex serif": { stack: '"IBM Plex Serif", Georgia, serif', googleFamily: "IBM+Plex+Serif:wght@400;600;700" },
  "ibm plex mono": { stack: '"IBM Plex Mono", ui-monospace, monospace', googleFamily: "IBM+Plex+Mono:wght@400;600;700" },
  "jetbrains mono": { stack: '"JetBrains Mono", ui-monospace, monospace', googleFamily: "JetBrains+Mono:wght@400;600;700" },
  "fira code": { stack: '"Fira Code", ui-monospace, monospace', googleFamily: "Fira+Code:wght@400;600;700" },
  "space grotesk": { stack: '"Space Grotesk", system-ui, sans-serif', googleFamily: "Space+Grotesk:wght@400;600;700" },
  "dm sans": { stack: '"DM Sans", system-ui, sans-serif', googleFamily: "DM+Sans:wght@400;600;700" },
  fraunces: { stack: '"Fraunces", Georgia, serif', googleFamily: "Fraunces:opsz,wght@9..144,500;9..144,700" },
  "crimson pro": { stack: '"Crimson Pro", Georgia, serif', googleFamily: "Crimson+Pro:wght@400;600;700" },
  "libre baskerville": { stack: '"Libre Baskerville", Georgia, serif', googleFamily: "Libre+Baskerville:wght@400;700" },
  literata: { stack: '"Literata", Georgia, serif', googleFamily: "Literata:opsz,wght@7..72,400;7..72,600;7..72,700" },
  "pt serif": { stack: '"PT Serif", Georgia, serif', googleFamily: "PT+Serif:wght@400;700" },
  "work sans": { stack: '"Work Sans", system-ui, sans-serif', googleFamily: "Work+Sans:wght@400;600;700" },
  "plus jakarta sans": { stack: '"Plus Jakarta Sans", system-ui, sans-serif', googleFamily: "Plus+Jakarta+Sans:wght@400;600;700" },
  "bricolage grotesque": { stack: '"Bricolage Grotesque", system-ui, sans-serif', googleFamily: "Bricolage+Grotesque:wght@500;700" },
  "ia writer quattro": { stack: '"iA Writer Quattro", var(--font-mono-system)' },
  quattro: { stack: '"iA Writer Quattro", var(--font-mono-system)' },
  geist: { stack: "var(--font-geist-sans), var(--font-sans-system)" },
  "geist sans": { stack: "var(--font-geist-sans), var(--font-sans-system)" },
  "geist serif": { stack: "var(--font-geist-serif), var(--font-serif-system)" },
  "geist mono": { stack: "var(--font-geist-mono), var(--font-mono-system)" },
  serif: { stack: "var(--font-serif-system)" },
  georgia: { stack: "Georgia, var(--font-serif-system)" },
  sans: { stack: "var(--font-sans-system)" },
  "sans-serif": { stack: "var(--font-sans-system)" },
  system: { stack: "var(--font-sans-system)" },
  "system-ui": { stack: "var(--font-sans-system)" },
  mono: { stack: "var(--font-mono-system)" },
  monospace: { stack: "var(--font-mono-system)" },
};

function parseHexRgb(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function relativeLuminance(hex: string): number | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  if (lumA === null || lumB === null) return 0;
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastingText(backgroundHex: string, preferredHex?: string): string {
  if (preferredHex && contrastRatio(backgroundHex, preferredHex) >= MIN_CONTRAST_RATIO) {
    return preferredHex;
  }
  return contrastRatio(backgroundHex, LIGHT_FALLBACK_TEXT) >= contrastRatio(backgroundHex, DARK_FALLBACK_TEXT)
    ? LIGHT_FALLBACK_TEXT
    : DARK_FALLBACK_TEXT;
}

export function resolvePublicationFont(name?: string): PublicationFontSpec | undefined {
  if (!name) return undefined;
  const normalized = name.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return ALLOWLISTED_FONTS[normalized];
}

export interface ResolvedStandardSiteCardTheme {
  style: CSSProperties;
  googleFamilies: string[];
}

export function resolveStandardSiteCardTheme(theme?: StandardSiteTheme): ResolvedStandardSiteCardTheme {
  const bg = theme?.background;
  const fg = bg ? pickContrastingText(bg, theme?.foreground) : undefined;
  const accent = theme?.accent;
  const accentFg = accent ? pickContrastingText(accent, theme?.accentForeground) : undefined;

  const headingSpec = resolvePublicationFont(theme?.headingFont);
  const bodySpec = resolvePublicationFont(theme?.bodyFont);
  const googleFamilies = [...new Set([headingSpec?.googleFamily, bodySpec?.googleFamily].filter((v): v is string => Boolean(v)))];

  const vars: Record<string, string> = {
    "--stansite-bg": bg ?? "var(--card)",
    "--stansite-fg": fg ?? "var(--foreground)",
    "--stansite-accent": accent ?? "var(--primary)",
    "--stansite-accent-fg": accentFg ?? "var(--primary-foreground)",
    "--stansite-heading-font": headingSpec?.stack ?? "var(--app-font-family)",
    "--stansite-body-font": bodySpec?.stack ?? "var(--app-font-family)",
  };

  return { style: vars as CSSProperties, googleFamilies };
}

const loadedGoogleFamilies = new Set<string>();

export function ensurePublicationFontsLoaded(googleFamilies: string[]): void {
  if (typeof document === "undefined" || !googleFamilies.length) return;
  for (const family of googleFamilies) {
    if (loadedGoogleFamilies.has(family)) continue;
    const id = `tsw-pub-font-${family.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    if (document.getElementById(id)) {
      loadedGoogleFamilies.add(family);
      continue;
    }
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${family}&display=swap`;
    document.head.appendChild(link);
    loadedGoogleFamilies.add(family);
  }
}
