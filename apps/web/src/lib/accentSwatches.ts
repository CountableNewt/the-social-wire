import type { AccentColorPreference } from "./appearance";

/** Light-mode primaries from globals.css `[data-accent]`, used as swatches. */
export const accentSwatches: Record<AccentColorPreference, string> = {
  red: "oklch(0.56 0.22 22)",
  orange: "oklch(0.72 0.18 55)",
  yellow: "oklch(0.85 0.17 92)",
  green: "oklch(0.56 0.17 150)",
  mint: "oklch(0.76 0.13 180)",
  teal: "oklch(0.64 0.11 210)",
  cyan: "oklch(0.7 0.14 235)",
  blue: "oklch(0.55 0.22 258)",
  indigo: "oklch(0.49 0.255 289)",
  purple: "oklch(0.55 0.24 315)",
  pink: "oklch(0.6 0.23 5)",
};

export function accentLabel(accent: AccentColorPreference): string {
  return accent.charAt(0).toUpperCase() + accent.slice(1);
}
