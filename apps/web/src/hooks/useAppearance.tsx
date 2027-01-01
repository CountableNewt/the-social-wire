"use client";

import {
  createContext,
  useCallback,
  useLayoutEffect,
  useState,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  ACCENT_COLOR_STORAGE_KEY,
  GLOW_STORAGE_KEY,
  DEFAULT_GLOW_INTENSITY,
  normalizeGlowIntensity,
  BOLD_TEXT_STORAGE_KEY,
  LOWERCASE_UI_STORAGE_KEY,
  DEFAULT_ACCENT_COLOR,
  FONT_FAMILY_STORAGE_KEY,
  FONT_STORAGE_KEY,
  resolveComputedTheme,
  THEME_STORAGE_KEY,
  SEPIA_STORAGE_KEY,
  CHARCOAL_STORAGE_KEY,
  type AccentColorPreference,
  type ComputedTheme,
  type FontFamilyPreference,
  type FontPreference,
  type ThemePreference,
} from "@/lib/appearance";

type AppearanceContextValue = {
  theme: ThemePreference;
  lightSepia: boolean;
  darkCharcoal: boolean;
  setLightSepia: (enabled: boolean) => void;
  setDarkCharcoal: (enabled: boolean) => void;
  computedTheme: ComputedTheme;
  setTheme: (theme: ThemePreference) => void;
  font: FontPreference;
  setFont: (font: FontPreference) => void;
  fontFamily: FontFamilyPreference;
  setFontFamily: (fontFamily: FontFamilyPreference) => void;
  lowercaseUi: boolean;
  setLowercaseUi: (enabled: boolean) => void;
  boldText: boolean;
  setBoldText: (enabled: boolean) => void;
  glowIntensity: number;
  setGlowIntensity: (value: number) => void;
  accentColor: AccentColorPreference;
  setAccentColor: (accentColor: AccentColorPreference) => void;
  showCompanions: boolean;
  setShowCompanions: (enabled: boolean) => void;
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
function readSystemDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function subscribe(listener: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener?.("change", listener);
  return () => media.removeEventListener?.("change", listener);
}

function applyAppearance(
  palette: string,
  computedTheme: ComputedTheme,
  font: FontPreference,
  fontFamily: FontFamilyPreference,
  lowercaseUi: boolean,
  boldText: boolean,
  accentColor: AccentColorPreference,
) {

  const root = document.documentElement;
  root.classList.toggle("dark", computedTheme === "dark");
  root.classList.toggle("light", computedTheme === "light");
  root.dataset.theme = palette;
  root.dataset.computedTheme = computedTheme;
  root.dataset.font = font;
  root.dataset.fontFamily = fontFamily;
  root.dataset.lowercaseUi = String(lowercaseUi);
  root.dataset.boldText = boldText ? "true" : "false";
  root.dataset.accent = accentColor;
  root.style.colorScheme = computedTheme;
}

export function AppearanceProvider({
  children,
  publicPage = false,
}: { children: ReactNode; publicPage?: boolean }) {
  const systemDark = useSyncExternalStore(subscribe, readSystemDark, () => false);
  const [theme, setTheme] = useState<ThemePreference>("system");
  const [font, setFont] = useState<FontPreference>("sans");
  const [fontFamily, setFontFamily] = useState<FontFamilyPreference>("system");
  const [boldText, setBoldText] = useState(false);
  const [accentColor, setAccentColor] = useState<AccentColorPreference>(DEFAULT_ACCENT_COLOR);

  const [lightSepia, setLightSepia] = useState(false);
  const [darkCharcoal, setDarkCharcoal] = useState(false);
  const [lowercaseUi, setLowercaseUi] = useState(false);
  const [glowIntensity, setGlow] = useState(DEFAULT_GLOW_INTENSITY);
  const [showCompanions, setShowCompanions] = useState(false);
  const setGlowIntensity = useCallback((value: number) => setGlow(normalizeGlowIntensity(value)), []);
  const computedTheme = resolveComputedTheme(theme, systemDark);
  const palette = computedTheme === "dark"
    ? (darkCharcoal ? "charcoal" : theme)
    : (lightSepia ? "sepia" : theme);

  useEffect(() => {
    // Discard preferences left by older versions without reading them.
    try {
      for (const key of [THEME_STORAGE_KEY, FONT_STORAGE_KEY, FONT_FAMILY_STORAGE_KEY,
        BOLD_TEXT_STORAGE_KEY, ACCENT_COLOR_STORAGE_KEY, SEPIA_STORAGE_KEY,
        CHARCOAL_STORAGE_KEY, LOWERCASE_UI_STORAGE_KEY, GLOW_STORAGE_KEY]) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Storage may be disabled.
    }
  }, []);

  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--glow-level", String(publicPage ? DEFAULT_GLOW_INTENSITY : glowIntensity));
    if (publicPage) {
      applyAppearance("system", resolveComputedTheme("system", systemDark), "sans", "system", false, false, DEFAULT_ACCENT_COLOR);
    } else {
      applyAppearance(palette, computedTheme, font, fontFamily, lowercaseUi, boldText, accentColor);
    }
  }, [publicPage, systemDark, accentColor, glowIntensity, lowercaseUi, boldText, font, fontFamily, palette, computedTheme]);

  const value = useMemo(
    () => ({
      theme,
      computedTheme,
      lightSepia,
      darkCharcoal,
      setLightSepia,
      setDarkCharcoal,
      setTheme,
      font,
      setFont,
      fontFamily,
      setFontFamily,
      lowercaseUi,
      setLowercaseUi,
      boldText,
      setBoldText,
      glowIntensity,
      setGlowIntensity,
      accentColor,
      setAccentColor,
      showCompanions,
      setShowCompanions,
    }),
    [
      glowIntensity,
      setGlowIntensity,
      accentColor,
      lowercaseUi,
      setLowercaseUi,
      boldText,
      font,
      fontFamily,
      setAccentColor,
      setBoldText,
      setFont,
      setFontFamily,
      setTheme,
      computedTheme,
      lightSepia,
      darkCharcoal,
      theme,
      showCompanions,
    ],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): AppearanceContextValue {
  const context = useContext(AppearanceContext);
  if (!context) {
    throw new Error("useAppearance must be used within AppearanceProvider");
  }
  return context;
}
