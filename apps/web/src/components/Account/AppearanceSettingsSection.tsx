"use client";

import {
  Bold,
  CaseLower,
  Check,
  Code2,
  Monitor,
  Moon,
  PawPrint,
  Sun,
  BookOpen,
  Eclipse,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

import { selectedOptionClassName } from "@/components/ui/button";
import { accentLabel, accentSwatches } from "@/lib/accentSwatches";
import { useAppearance } from "@/hooks/useAppearance";
import {
  ACCENT_COLOR_PREFERENCES,
  type FontFamilyPreference,
  type FontPreference,
} from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { CompanionStatusHint } from "@/components/Companions/CompanionStatusHint";

const modeOptions = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
] as const;

const fontOptions: Array<{
  value: FontPreference;
  label: string;
  icon: LucideIcon;
  style: CSSProperties;
}> = [
  {
    value: "sans",
    label: "Sans",
    icon: Type,
    style: { fontFamily: "var(--app-font-sans)" },
  },
  {
    value: "serif",
    label: "Serif",
    icon: Type,
    style: { fontFamily: "var(--app-font-serif)" },
  },
  {
    value: "mono",
    label: "Mono",
    icon: Code2,
    style: { fontFamily: "var(--app-font-mono)" },
  },
];

const fontFamilyOptions: Array<{
  value: FontFamilyPreference;
  label: string;
  style: CSSProperties;
}> = [
  {
    value: "system",
    label: "System Fonts",
    style: { fontFamily: "var(--font-sans-system)" },
  },
  {
    value: "geist",
    label: "Geist",
    style: { fontFamily: "var(--font-geist-sans), var(--font-sans-system)" },
  },
];

const fontLabels: Record<FontPreference, string> = {
  sans: "Sans",
  serif: "Serif",
  mono: "Mono",
};

const optionClassName =
  "flex min-h-12 items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors";

export function AppearanceSettingsSection() {
  const {
    theme,
    computedTheme,
    setTheme,
    lightSepia, setLightSepia,
    darkCharcoal, setDarkCharcoal,
    font,
    setFont,
    fontFamily,
    setFontFamily,
    boldText,
    setBoldText,
    lowercaseUi,
    setLowercaseUi,
    accentColor,
    setAccentColor,
    glowIntensity,
    setGlowIntensity,
    showCompanions,
    setShowCompanions,
  } = useAppearance();

  const themeGroups = [
    {
      title: "Theme",
      options: modeOptions.map(option => ({
        ...option, active: theme === option.value, select: () => setTheme(option.value),
      })),
    },
    {
      title: "When in Light Mode",
      options: [
        { label: "White", icon: Sun, active: !lightSepia, select: () => setLightSepia(false) },
        { label: "Sepia", icon: BookOpen, active: lightSepia, select: () => setLightSepia(true) },
      ],
    },
    {
      title: "When in Dark Mode",
      options: [
        { label: "Black", icon: Moon, active: !darkCharcoal, select: () => setDarkCharcoal(false) },
        { label: "Charcoal", icon: Eclipse, active: darkCharcoal, select: () => setDarkCharcoal(true) },
      ],
    },
  ];

  return (
    <section className="@container rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
      <h2 className="text-sm font-bold">Appearance</h2>
      <div className="mt-4 grid grid-cols-1 gap-5">
        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-foreground">Theme</h3>
            <span className="text-xs text-muted-foreground">
              {theme === "system"
                ? `System (${computedTheme === "dark" ? "Dark" : "Light"})`
                : modeOptions.find((option) => option.value === theme)?.label}
            </span>
          </div>
          <div className="mt-3 space-y-3">
            {themeGroups.map(({ title, options }) => (
              <div key={title} role="radiogroup" aria-label={title}>
                {title !== "Theme" && <p className="mb-1 text-xs text-muted-foreground">{title}</p>}
                <div className={cn("grid gap-2", title === "Theme" ? "@[24rem]:grid-cols-3" : "@[19rem]:grid-cols-2")}>
                  {options.map((option) => {
                    const active = option.active;
                    return (
                      <button
                        key={option.label}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={option.select}
                        className={cn(
                          optionClassName,
                          active
                            ? selectedOptionClassName
                            : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
                        )}
                      >
                        <option.icon
                          aria-hidden="true"
                          className="size-4 shrink-0"
                          strokeWidth={1.9}
                        />
                        <span className="min-w-0 flex-1 font-medium text-foreground">
                          {option.label}
                        </span>
                        {active ? (
                          <Check aria-hidden="true" className="size-4 shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-foreground">Accent Color</h3>
            <span className="text-xs text-muted-foreground">
              {accentLabel(accentColor)}
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="Accent Color"
            className="mt-3 grid grid-cols-1 gap-2 @[19rem]:grid-cols-2 @[29rem]:grid-cols-3 @[39rem]:grid-cols-4"
          >
            {ACCENT_COLOR_PREFERENCES.map((accent) => {
              const active = accent === accentColor;
              return (
                <button
                  key={accent}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setAccentColor(accent)}
                  className={cn(
                    "flex min-h-10 items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                    active
                      ? selectedOptionClassName
                      : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-full ring-1 ring-inset ring-foreground/10"
                    style={{ backgroundColor: accentSwatches[accent] }}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {accentLabel(accent)}
                  </span>
                  {active ? (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="mt-4 space-y-1">
            <div className="flex items-center justify-between gap-2 text-sm font-medium">
              <label htmlFor="glow-intensity">Glow Intensity</label>
              <span className="text-muted-foreground tabular-nums">{glowIntensity}%</span>
            </div>
            <input
              id="glow-intensity"
              className="block h-6 w-full cursor-pointer accent-primary"
              type="range"
              min={0}
              max={100}
              value={glowIntensity}
              aria-valuetext={glowIntensity === 0 ? "Off" : glowIntensity === 100 ? "Very Intense" : `${glowIntensity}%`}
              onChange={(event) => setGlowIntensity(event.currentTarget.valueAsNumber)}
            />
            <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground">
              <span>Off</span><span>Very Intense</span>
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-foreground">Font</h3>
            <span className="text-xs text-muted-foreground">
              {fontFamily === "geist" ? "Geist " : ""}
              {fontLabels[font]}
              {boldText ? " + Bold" : ""}
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="Font Family"
            className="mt-3 grid grid-cols-1 gap-2 @[25rem]:grid-cols-2"
          >
            {fontFamilyOptions.map((option) => {
              const active = option.value === fontFamily;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setFontFamily(option.value)}
                  className={cn(
                    optionClassName,
                    active
                      ? selectedOptionClassName
                      : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
                  )}
                >
                  <Type
                    aria-hidden="true"
                    className="size-4 shrink-0"
                    strokeWidth={1.9}
                  />
                  <span
                    className="min-w-0 flex-1 truncate text-base text-foreground"
                    style={option.style}
                  >
                    {option.label}
                  </span>
                  {active ? (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div
            role="radiogroup"
            aria-label="Font"
            className="mt-2 grid grid-cols-1 gap-2 @[29rem]:grid-cols-3"
          >
            {fontOptions.map((option) => {
              const active = option.value === font;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setFont(option.value)}
                  className={cn(
                    optionClassName,
                    active
                      ? selectedOptionClassName
                      : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
                  )}
                >
                  <option.icon
                    aria-hidden="true"
                    className="size-4 shrink-0"
                    strokeWidth={1.9}
                  />
                  <span
                    className="min-w-0 flex-1 truncate text-base text-foreground"
                    style={{
                      ...option.style,
                      fontWeight: boldText ? 700 : 400,
                    }}
                  >
                    {option.label}
                  </span>
                  {active ? (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-pressed={boldText}
            onClick={() => setBoldText(!boldText)}
            className={cn(
              "mt-2 flex min-h-10 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
              boldText
                ? selectedOptionClassName
                : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
            )}
          >
            <Bold
              aria-hidden="true"
              className="size-4 shrink-0"
              strokeWidth={1.9}
            />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              Bold Text
            </span>
            <span className="text-xs text-muted-foreground">
              {boldText ? "On" : "Off"}
            </span>
            {boldText ? (
              <Check aria-hidden="true" className="size-4 shrink-0" />
            ) : null}
          </button>
          <button
            type="button"
            aria-pressed={lowercaseUi}
            onClick={() => setLowercaseUi(!lowercaseUi)}
            className={cn(
              "mt-2 flex min-h-10 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
              lowercaseUi
                ? selectedOptionClassName
                : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
            )}
          >
            <CaseLower
              aria-hidden="true"
              className="size-4 shrink-0"
              strokeWidth={1.9}
            />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              Remove Title Case
            </span>
            <span className="text-xs text-muted-foreground">
              {lowercaseUi ? "On" : "Off"}
            </span>
            {lowercaseUi ? (
              <Check aria-hidden="true" className="size-4 shrink-0" />
            ) : null}
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-foreground">Companions</h3>
            <span className="text-xs text-muted-foreground">
              {showCompanions ? "On" : "Off"}
            </span>
          </div>
          <button
            type="button"
            aria-pressed={showCompanions}
            onClick={() => setShowCompanions(!showCompanions)}
            className={cn(
              "mt-3 flex min-h-10 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
              showCompanions
                ? selectedOptionClassName
                : "border-border bg-background text-muted-foreground hover:border-primary/45 hover:text-foreground",
            )}
          >
            <PawPrint
              aria-hidden="true"
              className="size-4 shrink-0"
              strokeWidth={1.9}
            />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              Walking Companions
            </span>
            <span className="text-xs text-muted-foreground">
              {showCompanions ? "On" : "Off"}
            </span>
            {showCompanions ? (
              <Check aria-hidden="true" className="size-4 shrink-0" />
            ) : null}
          </button>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Have your rpg.actor walk your Atmochi along the bottom of the app.
          </p>
          <CompanionStatusHint enabled={showCompanions} />
        </div>
      </div>
    </section>
  );
}
