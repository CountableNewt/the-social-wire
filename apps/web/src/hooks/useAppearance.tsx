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
  BOLD_TEXT_STORAGE_KEY,
  DEFAULT_ACCENT_COLOR,
  FONT_FAMILY_STORAGE_KEY,
  FONT_STORAGE_KEY,
  isAccentColorPreference,
  isBoldTextPreference,
  isFontFamilyPreference,
  isFontPreference,
  isThemePreference,
  resolveComputedTheme,
  GLOW_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type AccentColorPreference,
  type ComputedTheme,
  type FontFamilyPreference,
  type FontPreference,
  type ThemePreference,
} from "@/lib/appearance";

type AppearanceContextValue = {
  theme: ThemePreference;
  computedTheme: ComputedTheme;
  setTheme: (theme: ThemePreference) => void;
  font: FontPreference;
  setFont: (font: FontPreference) => void;
  fontFamily: FontFamilyPreference;
  setFontFamily: (fontFamily: FontFamilyPreference) => void;
  boldText: boolean;
  setBoldText: (enabled: boolean) => void;
  accentColor: AccentColorPreference;
  glowEnabled: boolean;
  setGlowEnabled: (enabled: boolean) => void;
  setAccentColor: (accentColor: AccentColorPreference) => void;
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
const subscribers = new Set<() => void>();
const SERVER_SNAPSHOT = `system|sans|system|0|light|${DEFAULT_ACCENT_COLOR}`;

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

function readStoredBoldText(): boolean {
  try {
    const stored = window.localStorage.getItem(BOLD_TEXT_STORAGE_KEY);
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

function readGlow() {
  try {
    return window.localStorage.getItem(GLOW_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function getSnapshot(): string {
  return [
    readStoredTheme(),
    readStoredFont(),
    readStoredFontFamily(),
    readStoredBoldText() ? "1" : "0",
    readSystemDark() ? "dark" : "light",
    readStoredAccentColor(),
    readGlow() ? "1" : "0",
  ].join("|");
}

function parseSnapshot(snapshot: string) {
  const [
    storedTheme,
    storedFont,
    storedFontFamily,
    storedBold,
    systemTheme,
    storedAccent,
    storedGlow,
  ] = snapshot.split("|");
  return {
    theme: isThemePreference(storedTheme) ? storedTheme : "system",
    font: isFontPreference(storedFont) ? storedFont : "sans",
    fontFamily: isFontFamilyPreference(storedFontFamily)
      ? storedFontFamily
      : "system",
    boldText: isBoldTextPreference(storedBold) ? storedBold === "1" : false,
    glowEnabled: storedGlow !== "0",
    systemDark: systemTheme === "dark",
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

function applyAppearance(
  theme: ThemePreference,
  systemDark: boolean,
  font: FontPreference,
  fontFamily: FontFamilyPreference,
  boldText: boolean,
  accentColor: AccentColorPreference,
) {
  const computedTheme = resolveComputedTheme(theme, systemDark);
  const root = document.documentElement;
  root.classList.toggle("dark", computedTheme === "dark");
  root.classList.toggle("light", computedTheme === "light");
  root.dataset.theme = theme;
  root.dataset.computedTheme = computedTheme;
  root.dataset.font = font;
  root.dataset.fontFamily = fontFamily;
  root.dataset.boldText = boldText ? "true" : "false";
  root.dataset.accent = accentColor;
  root.style.colorScheme = computedTheme;
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
  const { theme, font, fontFamily, boldText, systemDark, accentColor, glowEnabled } =
    parseSnapshot(snapshot);

  useEffect(() => {
    document.documentElement.dataset.glow = glowEnabled ? "on" : "off";
    applyAppearance(theme, systemDark, font, fontFamily, boldText, accentColor);
  }, [glowEnabled, accentColor, boldText, font, fontFamily, systemDark, theme]);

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

  const setGlowEnabled = useCallback((enabled: boolean) => {
    try {
      window.localStorage.setItem(GLOW_STORAGE_KEY, enabled ? "1" : "0");
    } catch {
      // Storage may be unavailable.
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

  const value = useMemo(
    () => ({
      theme,
      computedTheme: resolveComputedTheme(theme, systemDark),
      setTheme,
      font,
      setFont,
      fontFamily,
      setFontFamily,
      boldText,
      setBoldText,
      accentColor,
      glowEnabled,
      setGlowEnabled,
      setAccentColor,
    }),
    [
      accentColor,
      boldText,
      font,
      fontFamily,
      glowEnabled,
      setGlowEnabled,
      setAccentColor,
      setBoldText,
      setFont,
      setFontFamily,
      setTheme,
      systemDark,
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
