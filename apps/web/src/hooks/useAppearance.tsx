"use client";

import {
  createContext,
  useCallback,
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
  isAccentColorPreference,
  isBoldTextPreference,
  isFontFamilyPreference,
  isFontPreference,
  isThemePreference,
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
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
const subscribers = new Set<() => void>();
const SERVER_SNAPSHOT = `system|0|0|sans|system|0|0|light|${DEFAULT_ACCENT_COLOR}|${DEFAULT_GLOW_INTENSITY}`;

function readStoredTheme(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function readStoredFont(): FontPreference {
  try {
    const stored = window.localStorage.getItem(FONT_STORAGE_KEY);
    return isFontPreference(stored) ? stored : "sans";
  } catch {
    return "sans";
  }
}

function readStoredFontFamily(): FontFamilyPreference {
  try {
    const stored = window.localStorage.getItem(FONT_FAMILY_STORAGE_KEY);
    return isFontFamilyPreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function readStoredFlag(key: string): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    return isBoldTextPreference(stored) ? stored === "1" : false;
  } catch {
    return false;
  }
}

function readStoredAccentColor(): AccentColorPreference {
  try {
    const stored = window.localStorage.getItem(ACCENT_COLOR_STORAGE_KEY);
    return isAccentColorPreference(stored) ? stored : DEFAULT_ACCENT_COLOR;
  } catch {
    return DEFAULT_ACCENT_COLOR;
  }
}

function readSystemDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function readStoredGlow(): number {
  try {
    const raw = window.localStorage.getItem(GLOW_STORAGE_KEY);
    return normalizeGlowIntensity(raw ? Number(raw) : undefined);
  } catch {
    return DEFAULT_GLOW_INTENSITY;
  }
}

function getSnapshot(): string {
  return [
    readStoredTheme(),
    readStoredFlag(SEPIA_STORAGE_KEY) ? "1" : "0",
    readStoredFlag(CHARCOAL_STORAGE_KEY) ? "1" : "0",
    readStoredFont(),
    readStoredFontFamily(),
    readStoredFlag(LOWERCASE_UI_STORAGE_KEY) ? "1" : "0",
    readStoredFlag(BOLD_TEXT_STORAGE_KEY) ? "1" : "0",
    readSystemDark() ? "dark" : "light",
    readStoredAccentColor(),
    readStoredGlow(),
  ].join("|");
}

function parseSnapshot(snapshot: string) {
  const [
    storedTheme,
    storedSepia,
    storedCharcoal,
    storedFont,
    storedFontFamily,
    storedLowercase,
    storedBold,
    systemTheme,
    storedAccent,
    storedGlow,
  ] = snapshot.split("|");
  return {
    lightSepia: storedSepia === "1",
    darkCharcoal: storedCharcoal === "1",
    theme: isThemePreference(storedTheme) ? storedTheme : "system",
    font: isFontPreference(storedFont) ? storedFont : "sans",
    fontFamily: isFontFamilyPreference(storedFontFamily)
      ? storedFontFamily
      : "system",
    lowercaseUi: storedLowercase === "1",
    boldText: isBoldTextPreference(storedBold) ? storedBold === "1" : false,
    systemDark: systemTheme === "dark",
    glowIntensity: normalizeGlowIntensity(Number(storedGlow)),
    accentColor: isAccentColorPreference(storedAccent)
      ? storedAccent
      : DEFAULT_ACCENT_COLOR,
  };
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener?.("change", listener);
  window.addEventListener("storage", listener);

  return () => {
    subscribers.delete(listener);
    media.removeEventListener?.("change", listener);
    window.removeEventListener("storage", listener);
  };
}

function notify() {
  subscribers.forEach((listener) => listener());
}

function flagSetter(key: string) {
  return (enabled: boolean) => {
    try {
      if (enabled) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
    } catch {
      // Storage may be unavailable in private browsing.
    }
    notify();
  };
}

const setLightSepia = flagSetter(SEPIA_STORAGE_KEY);
const setDarkCharcoal = flagSetter(CHARCOAL_STORAGE_KEY);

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

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
  const { theme, lightSepia, darkCharcoal, font, fontFamily, lowercaseUi, boldText, systemDark, accentColor, glowIntensity } =
    parseSnapshot(snapshot);
  const computedTheme = resolveComputedTheme(theme, systemDark);
  const palette = computedTheme === "dark"
    ? (darkCharcoal ? "charcoal" : theme)
    : (lightSepia ? "sepia" : theme);

  useEffect(() => {
    document.documentElement.style.setProperty("--glow-level", String(glowIntensity));
    applyAppearance(palette, computedTheme, font, fontFamily, lowercaseUi, boldText, accentColor);
  }, [accentColor, glowIntensity, lowercaseUi, boldText, font, fontFamily, palette, computedTheme]);

  const setTheme = useCallback((nextTheme: ThemePreference) => {
    try {
      if (nextTheme === "system") {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      }
    } catch {
      // Ignore unavailable browser storage.
    }
    notify();
  }, []);

  const setFont = useCallback((nextFont: FontPreference) => {
    try {
      if (nextFont === "sans") {
        window.localStorage.removeItem(FONT_STORAGE_KEY);
      } else {
        window.localStorage.setItem(FONT_STORAGE_KEY, nextFont);
      }
    } catch {
      // Ignore unavailable browser storage.
    }
    notify();
  }, []);

  const setFontFamily = useCallback((nextFontFamily: FontFamilyPreference) => {
    try {
      if (nextFontFamily === "system") {
        window.localStorage.removeItem(FONT_FAMILY_STORAGE_KEY);
      } else {
        window.localStorage.setItem(FONT_FAMILY_STORAGE_KEY, nextFontFamily);
      }
    } catch {
      // Ignore unavailable browser storage.
    }
    notify();
  }, []);

  const setBoldText = useCallback((enabled: boolean) => {
    try {
      if (enabled) {
        window.localStorage.setItem(BOLD_TEXT_STORAGE_KEY, "1");
      } else {
        window.localStorage.removeItem(BOLD_TEXT_STORAGE_KEY);
      }
    } catch {
      // Ignore unavailable browser storage.
    }
    notify();
  }, []);

  const setLowercaseUi = useCallback((enabled: boolean) => {
    try {
      if (enabled) {
        window.localStorage.setItem(LOWERCASE_UI_STORAGE_KEY, "1");
      } else {
        window.localStorage.removeItem(LOWERCASE_UI_STORAGE_KEY);
      }
    } catch {
      // Ignore unavailable browser storage.
    }
    notify();
  }, []);

  const setAccentColor = useCallback(
    (nextAccentColor: AccentColorPreference) => {
      try {
        if (nextAccentColor === DEFAULT_ACCENT_COLOR) {
          window.localStorage.removeItem(ACCENT_COLOR_STORAGE_KEY);
        } else {
          window.localStorage.setItem(ACCENT_COLOR_STORAGE_KEY, nextAccentColor);
        }
      } catch {
        // Ignore unavailable browser storage.
      }
      notify();
    },
    [],
  );

  const setGlowIntensity = useCallback((value: number) => {
    const level = normalizeGlowIntensity(value);
    try {
      if (level === DEFAULT_GLOW_INTENSITY) window.localStorage.removeItem(GLOW_STORAGE_KEY);
      else window.localStorage.setItem(GLOW_STORAGE_KEY, String(level));
    } catch {
      // Storage may be unavailable in private browsing.
    }
    notify();
  }, []);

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
