"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { PublishTimeField } from "@/components/ContentCalendar/PublishTimeField";

export function ScheduleTimingControls({ inline = false, mode, value, disabled, onModeChange, onChange }: { inline?: boolean; mode: "now" | "schedule"; value: string; disabled: boolean; onModeChange: (mode: "now" | "schedule") => void; onChange: (value: string) => void }) {
  const terms = useSocialTerminology();
  return <div className={inline ? "contents" : "space-y-2"}>
    <div className="ml-auto inline-flex items-center rounded-full bg-foreground/[0.05] p-0.5" aria-label="Publishing Time">{(["now", "schedule"] as const).map(option => <button key={option} type="button" disabled={disabled} aria-pressed={mode === option} className={`rounded-full px-3 @max-[18rem]/timing:px-1.5 @max-[16rem]/timing:px-1 @max-[16rem]/timing:text-[11px] py-1 text-xs font-medium transition-colors disabled:opacity-50 ${mode === option ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`} onClick={() => onModeChange(option)}>{option === "now" ? `${terms.post} Now` : "Schedule"}</button>)}</div>
    {mode === "schedule" ? <div className="w-full"><PublishTimeField value={value} disabled={disabled} onChange={onChange} /></div> : null}
  </div>;
}
