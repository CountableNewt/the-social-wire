export type AtmoRsvpTicketTheme = { from: string; via: string; to: string; deep: string };

/** atmo.rsvp event themes name a Tailwind palette; each maps to a white-text-safe ticket gradient. */
const THEMES: Record<string, AtmoRsvpTicketTheme> = {
  pink: { from: "#e60076", via: "#ff4fa3", to: "#ff8a3d", deep: "#7c3aed" },
  rose: { from: "#e11d48", via: "#fb7185", to: "#fb923c", deep: "#be123c" },
  red: { from: "#dc2626", via: "#f87171", to: "#fb923c", deep: "#991b1b" },
  orange: { from: "#ea580c", via: "#fb923c", to: "#f59e0b", deep: "#c2410c" },
  amber: { from: "#d97706", via: "#f59e0b", to: "#f97316", deep: "#b45309" },
  yellow: { from: "#a16207", via: "#ca8a04", to: "#ea580c", deep: "#854d0e" },
  lime: { from: "#4d7c0f", via: "#65a30d", to: "#ca8a04", deep: "#3f6212" },
  green: { from: "#16a34a", via: "#22c55e", to: "#65a30d", deep: "#15803d" },
  emerald: { from: "#059669", via: "#10b981", to: "#0891b2", deep: "#047857" },
  teal: { from: "#0d9488", via: "#14b8a6", to: "#0284c7", deep: "#0f766e" },
  cyan: { from: "#0891b2", via: "#06b6d4", to: "#6366f1", deep: "#0e7490" },
  sky: { from: "#0284c7", via: "#0ea5e9", to: "#6366f1", deep: "#0369a1" },
  blue: { from: "#2563eb", via: "#3b82f6", to: "#8b5cf6", deep: "#1d4ed8" },
  indigo: { from: "#4f46e5", via: "#6366f1", to: "#c026d3", deep: "#4338ca" },
  violet: { from: "#7c3aed", via: "#8b5cf6", to: "#ec4899", deep: "#6d28d9" },
  purple: { from: "#9333ea", via: "#a855f7", to: "#ec4899", deep: "#7e22ce" },
  fuchsia: { from: "#c026d3", via: "#d946ef", to: "#f97316", deep: "#7c3aed" },
};

export function atmoRsvpTicketTheme(accent: string | undefined): AtmoRsvpTicketTheme {
  return (accent && THEMES[accent]) || THEMES.pink;
}
