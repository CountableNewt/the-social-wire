import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppearanceSettingsSection } from "@/components/Account/AppearanceSettingsSection";
import { AppearanceProvider } from "@/hooks/useAppearance";
import {
  ACCENT_COLOR_STORAGE_KEY,
  GLOW_STORAGE_KEY,
  BOLD_TEXT_STORAGE_KEY,
  LOWERCASE_UI_STORAGE_KEY,
  FONT_FAMILY_STORAGE_KEY,
  FONT_STORAGE_KEY,
  THEME_STORAGE_KEY,
  SEPIA_STORAGE_KEY,
  CHARCOAL_STORAGE_KEY,
} from "@/lib/appearance";

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
const systemThemeListeners = new Set<() => void>();
let systemDark = false;

function setSystemDark(dark: boolean) {
  act(() => {
    systemDark = dark;
    systemThemeListeners.forEach((listener) => listener());
  });
}

beforeEach(() => {
  systemDark = false;
  systemThemeListeners.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      get matches() {
        return query === "(prefers-color-scheme: dark)" && systemDark;
      },
      addEventListener: (event: string, listener: () => void) => {
        if (event === "change") systemThemeListeners.add(listener);
      },
      removeEventListener: (event: string, listener: () => void) => {
        if (event === "change") systemThemeListeners.delete(listener);
      },
    }),
  });
  window.localStorage.removeItem(SEPIA_STORAGE_KEY);
  window.localStorage.removeItem(CHARCOAL_STORAGE_KEY);
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  window.localStorage.removeItem(FONT_STORAGE_KEY);
  window.localStorage.removeItem(FONT_FAMILY_STORAGE_KEY);
  window.localStorage.removeItem(LOWERCASE_UI_STORAGE_KEY);
  window.localStorage.removeItem(BOLD_TEXT_STORAGE_KEY);
  window.localStorage.removeItem(ACCENT_COLOR_STORAGE_KEY);
  window.localStorage.removeItem(GLOW_STORAGE_KEY);
});

afterEach(() => {
  cleanup();
  expect(systemThemeListeners.size).toBe(0);
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  document.documentElement.classList.remove("dark", "light");
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.computedTheme;
  delete document.documentElement.dataset.font;
  delete document.documentElement.dataset.fontFamily;
  delete document.documentElement.dataset.lowercaseUi;
  delete document.documentElement.dataset.boldText;
  delete document.documentElement.dataset.accent;
  document.documentElement.style.removeProperty("color-scheme");
});

describe("AppearanceSettingsSection", () => {
  it("keeps palette and glow independent of system changes", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
    const root = document.documentElement;
    fireEvent.change(screen.getByRole("slider", { name: "Glow Intensity" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    fireEvent.click(screen.getByRole("radio", { name: "Sepia" }));
    setSystemDark(true);
    expect(root.dataset.theme).toBe("sepia");
    expect(root.dataset.computedTheme).toBe("light");
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    fireEvent.click(screen.getByRole("radio", { name: "Charcoal" }));
    setSystemDark(false);
    expect(root.dataset.theme).toBe("charcoal");
    expect(root.dataset.computedTheme).toBe("dark");
    expect(root.style.getPropertyValue("--glow-level")).toBe("0");
  });

  it("initially follows a dark system preference without a stored override", () => {
    systemDark = true;
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    expect(screen.getByRole("radio", { name: "System" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("System (Dark)")).toBeTruthy();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
    expect(document.documentElement.dataset.theme).toBe("system");
    expect(document.documentElement.dataset.computedTheme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("follows live system dark and light changes", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    setSystemDark(true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByText("System (Dark)")).toBeTruthy();
    expect(document.documentElement.style.colorScheme).toBe("dark");

    setSystemDark(false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(screen.getByText("System (Light)")).toBeTruthy();
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("preserves an explicit Light override during system changes", () => {
    systemDark = true;
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));

    setSystemDark(false);
    setSystemDark(true);

    expect(screen.getByRole("radio", { name: "White" }).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("removes the Light override and applies dark when System is selected", () => {
    systemDark = true;
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));

    fireEvent.click(screen.getByRole("radio", { name: "System" }));

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(screen.getByText("System (Dark)")).toBeTruthy();
  });

  it("ignores legacy choices and restores account styling after public navigation", () => {
    window.localStorage.setItem(FONT_FAMILY_STORAGE_KEY, "geist");
    window.localStorage.setItem(ACCENT_COLOR_STORAGE_KEY, "teal");
    const page = (publicPage: boolean) => (
      <AppearanceProvider publicPage={publicPage}><AppearanceSettingsSection /></AppearanceProvider>
    );
    const { rerender } = render(page(false));
    const root = document.documentElement.dataset;
    expect(root.fontFamily).toBe("system");
    expect(root.accent).toBe("indigo");
    fireEvent.click(screen.getByRole("radio", { name: "Geist" }));
    fireEvent.click(screen.getByRole("radio", { name: "Teal" }));
    rerender(page(true));
    expect(root.fontFamily).toBe("system");
    expect(root.accent).toBe("indigo");
    rerender(page(false));
    expect(root.fontFamily).toBe("geist");
    expect(root.accent).toBe("teal");
  });

  it("applies without persisting theme, font, and bold text choices", () => {
    render(
      <AppearanceProvider>
        <AppearanceSettingsSection />
      </AppearanceProvider>,
    );

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    fireEvent.click(screen.getByRole("radio", { name: "Serif" }));
    fireEvent.click(screen.getByRole("button", { name: /Bold Text/ }));

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(FONT_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(BOLD_TEXT_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dataset.font).toBe("serif");
    expect(document.documentElement.dataset.boldText).toBe("true");
  });

  it("defaults to System Fonts without a stored font family", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    expect(screen.getByRole("radio", { name: "System Fonts" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Geist" }).getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.dataset.fontFamily).toBe("system");
    expect(window.localStorage.getItem(FONT_FAMILY_STORAGE_KEY)).toBeNull();
  });

  it("applies without persisting the Geist font family across every face", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    fireEvent.click(screen.getByRole("radio", { name: "Geist" }));
    expect(window.localStorage.getItem(FONT_FAMILY_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.fontFamily).toBe("geist");
    expect(screen.getByText("Geist Sans")).toBeTruthy();

    for (const [label, face] of [["Serif", "serif"], ["Mono", "mono"], ["Sans", "sans"]] as const) {
      fireEvent.click(screen.getByRole("radio", { name: label }));
      expect(document.documentElement.dataset.font).toBe(face);
      expect(document.documentElement.dataset.fontFamily).toBe("geist");
      expect(screen.getByText(`Geist ${label}`)).toBeTruthy();
    }
  });

  it("previews each face with the active font family variables", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    const previewFamily = (name: string) =>
      screen.getByRole("radio", { name }).querySelector<HTMLElement>("span[style]")?.style.fontFamily;

    expect(previewFamily("Sans")).toBe("var(--app-font-sans)");
    expect(previewFamily("Serif")).toBe("var(--app-font-serif)");
    expect(previewFamily("Mono")).toBe("var(--app-font-mono)");
  });

  it("resets the Geist family when System Fonts is selected", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
    fireEvent.click(screen.getByRole("radio", { name: "Geist" }));

    expect(screen.getByRole("radio", { name: "Geist" }).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.fontFamily).toBe("geist");

    fireEvent.click(screen.getByRole("radio", { name: "System Fonts" }));

    expect(window.localStorage.getItem(FONT_FAMILY_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.fontFamily).toBe("system");
  });

  it("defaults to the Indigo Theme Color without persisting a new choice", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    expect(screen.getByRole("radio", { name: "Indigo" }).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.accent).toBe("indigo");
    expect(window.localStorage.getItem(ACCENT_COLOR_STORAGE_KEY)).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Teal" }));
    expect(window.localStorage.getItem(ACCENT_COLOR_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.accent).toBe("teal");

    fireEvent.click(screen.getByRole("radio", { name: "Indigo" }));
    expect(window.localStorage.getItem(ACCENT_COLOR_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.accent).toBe("indigo");
  });

  it("previews without persisting glow intensity including Off", () => {
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
    const slider = screen.getByRole("slider", { name: "Glow Intensity" }) as HTMLInputElement;
    expect(slider.value).toBe("50");
    for (const value of ["0", "100", "50"]) {
      fireEvent.change(slider, { target: { value } });
      expect(document.documentElement.style.getPropertyValue("--glow-level")).toBe(value);
      expect(window.localStorage.getItem(GLOW_STORAGE_KEY)).toBeNull();
    }
  });

  it("ignores an unknown stored Theme Color", () => {
    window.localStorage.setItem(ACCENT_COLOR_STORAGE_KEY, "chartreuse");
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    expect(screen.getByRole("radio", { name: "Indigo" }).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.accent).toBe("indigo");
  });

  it("ignores an unknown stored font family", () => {
    window.localStorage.setItem(FONT_FAMILY_STORAGE_KEY, "comic-sans");
    render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);

    expect(screen.getByRole("radio", { name: "System Fonts" }).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.fontFamily).toBe("system");
  });
});

it("remembers lowercase UI across mounts and restores original casing when disabled", () => {
  const panel = <AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>;
  const toggle = () => screen.getByRole("button", { name: /Remove Title Case/ });
  render(panel);
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(toggle());
  expect(document.documentElement.dataset.lowercaseUi).toBe("true");
  expect(toggle().className.includes("border-[color:var(--purple-sidebar-selected-border)]")).toBe(true);

  expect(toggle().getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(toggle());
  expect(document.documentElement.dataset.lowercaseUi).toBe("false");
  expect(window.localStorage.getItem(LOWERCASE_UI_STORAGE_KEY)).toBeNull();
});

it("remembers independent light and dark palettes while following the system", () => {
  const panel = <AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>;
  render(panel);
  const radio = (name: string) => screen.getByRole("radio", { name });
  const root = document.documentElement;
  for (const name of ["System", "White", "Black"]) {
    expect(radio(name).getAttribute("aria-checked")).toBe("true");
  }
  fireEvent.click(radio("Charcoal"));
  expect(root.dataset.computedTheme).toBe("light");
  fireEvent.click(radio("Sepia"));
  expect(root.dataset.theme).toBe("sepia");

  setSystemDark(true);
  expect(root.dataset.theme).toBe("charcoal");
  fireEvent.click(radio("White"));
  expect(root.dataset.theme).toBe("charcoal");
  setSystemDark(false);
  expect(root.dataset.theme).toBe("system");
  expect(radio("System").getAttribute("aria-checked")).toBe("true");
  expect(radio("Charcoal").getAttribute("aria-checked")).toBe("true");
});

it("toggles Walking Companions on and off without persisting to localStorage", () => {
  render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
  const toggle = screen.getByRole("button", { name: /Walking Companions/ });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
});

it.each(["system", "light", "dark"])("preserves a saved %s mode when either palette changes", (mode) => {
  render(<AppearanceProvider><AppearanceSettingsSection /></AppearanceProvider>);
  const radio = (name: string) => screen.getByRole("radio", { name });
  fireEvent.click(radio(mode[0].toUpperCase() + mode.slice(1)));
  expect(radio("White").getAttribute("aria-checked")).toBe("true");
  expect(radio("Black").getAttribute("aria-checked")).toBe("true");
  for (const palette of ["Sepia", "Charcoal"]) {
    fireEvent.click(radio(palette));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  }
  setSystemDark(true);
  expect(document.documentElement.dataset.theme).toBe(mode === "light" ? "sepia" : "charcoal");
  setSystemDark(false);
  expect(document.documentElement.dataset.theme).toBe(mode === "dark" ? "charcoal" : "sepia");
});
