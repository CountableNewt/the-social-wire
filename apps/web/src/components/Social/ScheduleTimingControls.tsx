"use client";

import { PublishTimeField } from "@/components/ContentCalendar/PublishTimeField";

export function ScheduleTimingControls({ mode, value, disabled, onModeChange, onChange }: { mode: "now" | "schedule"; value: string; disabled: boolean; onModeChange: (mode: "now" | "schedule") => void; onChange: (value: string) => void }) {
  return <div className="space-y-2">
    <div className="inline-flex items-center rounded-full bg-foreground/[0.05] p-0.5" aria-label="Publishing Time">{(["now", "schedule"] as const).map(option => <button key={option} type="button" disabled={disabled} aria-pressed={mode === option} className={`rounded-full px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${mode === option ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`} onClick={() => onModeChange(option)}>{option === "now" ? "Post Now" : "Schedule"}</button>)}</div>
    {mode === "schedule" ? <PublishTimeField value={value} disabled={disabled} onChange={onChange} /> : null}
  </div>;
}
