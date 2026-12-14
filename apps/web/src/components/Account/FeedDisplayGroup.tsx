"use client";

import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Switch } from "@/components/ui/switch";

type Toggle = { visible: boolean; onChange: (visible: boolean) => void };
export type DisplayRow = Toggle & { label: string; count?: Toggle };

type Props = DisplayRow & {
  disabled: boolean;
  rows?: DisplayRow[];
};

export function FeedDisplayGroup({ label, visible, onChange, disabled, rows = [] }: Props) {
  const [expanded, setExpanded] = useState(false);
  const panel = useId();
  const hasCounts = rows.some(row => row.count);
  return (
    <div>
      <div className="flex min-h-11 items-center gap-3 text-sm font-medium">
        {rows.length ? (
          <button type="button" aria-expanded={expanded} aria-controls={panel} aria-label={label}
            onClick={() => setExpanded(!expanded)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left hover:text-primary">
            <ChevronRight className={expanded ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"} aria-hidden />
            {label}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">
              {rows.filter(row => row.visible).length}/{rows.length}
            </span>
          </button>
        ) : <span className="flex-1 pl-6">{label}</span>}
        <Switch aria-label={`Show ${label} Section`} checked={visible} disabled={disabled}
          onCheckedChange={value => onChange(value)} />
      </div>
      <div id={panel} hidden={!expanded}>
        {expanded && <div className="mb-2 ml-2 border-l pl-3 text-sm">
          {hasCounts && <div className="flex justify-end gap-6 text-xs text-muted-foreground">
            <span className="w-8 text-center">Count</span><span className="w-8 text-center">Show</span>
          </div>}
          {rows.map(row => (
            <div key={row.label} className="flex min-h-10 items-center gap-6">
              <span className="min-w-0 flex-1 wrap-anywhere">{row.label}</span>
              {row.count && <Switch aria-label={`Show ${row.label} Count`} checked={row.count.visible}
                disabled={disabled || !visible || !row.visible} onCheckedChange={value => row.count?.onChange(value)} />}
              <Switch aria-label={`Show ${row.label}`} checked={row.visible}
                disabled={disabled || !visible} onCheckedChange={value => row.onChange(value)} />
            </div>
          ))}
        </div>}
      </div>
    </div>
  );
}
