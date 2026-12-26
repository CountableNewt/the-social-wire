export type ThemePreference = "light" | "dark" | "system";
export type ComputedTheme = "light" | "dark";
export type FontPreference = "sans" | "serif" | "mono";
export type FontFamilyPreference = "system" | "geist";

/** Mirrors the native app's Theme Color choices (`AppAccentColor`). */
export const ACCENT_COLOR_PREFERENCES = [
  "red",
  "orange",
  "yellow",
  "green",
  "mint",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "purple",
  "pink",
] as const;
export type AccentColorPreference = (typeof ACCENT_COLOR_PREFERENCES)[number];
export const DEFAULT_ACCENT_COLOR: AccentColorPreference = "indigo";

export const SEPIA_STORAGE_KEY = "the-social-wire.sepia.v1";
export const CHARCOAL_STORAGE_KEY = "the-social-wire.charcoal.v1";
export const THEME_STORAGE_KEY = "the-social-wire.theme.v1";
export const FONT_STORAGE_KEY = "the-social-wire.font.v1";
export const FONT_FAMILY_STORAGE_KEY = "the-social-wire.font-family.v1";
export const LOWERCASE_UI_STORAGE_KEY = "the-social-wire.lowercase-ui.v1";
export const BOLD_TEXT_STORAGE_KEY = "the-social-wire.bold-text.v1";
export const ACCENT_COLOR_STORAGE_KEY = "the-social-wire.accent-color.v1";

export function isThemePreference(
  value: string | null,
): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function isFontPreference(
  value: string | null,
): value is FontPreference {
  return value === "sans" || value === "serif" || value === "mono";
}

export function isFontFamilyPreference(
  value: string | null,
): value is FontFamilyPreference {
  return value === "system" || value === "geist";
}

export function isBoldTextPreference(value: string | null): value is "1" | "0" {
  return value === "1" || value === "0";
}

export function isAccentColorPreference(
  value: unknown,
): value is AccentColorPreference {
  return (
    typeof value === "string" &&
    (ACCENT_COLOR_PREFERENCES as readonly string[]).includes(value)
  );
}

export function resolveComputedTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ComputedTheme {
  if (preference === "dark") return "dark";
  if (preference === "light") return "light";
  return systemDark ? "dark" : "light";
}

export const GLOW_STORAGE_KEY = "the-social-wire.glow-intensity.v1";
export const DEFAULT_GLOW_INTENSITY = 50;

export function normalizeGlowIntensity(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : DEFAULT_GLOW_INTENSITY;
}
