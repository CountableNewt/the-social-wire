"use client";

import { Fragment } from "react";
import { formatShortcutToken } from "@/lib/keyboardShortcuts";

export function ShortcutKeyCombo({
  combo,
  mac,
  sequence = false,
}: {
  combo: readonly string[];
  mac: boolean;
  sequence?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {combo.map((token, index) => (
        <Fragment key={`${token}-${index}`}>
          {index > 0 ? (
            <span className="text-[10px] text-muted-foreground">
              {sequence ? "then" : "+"}
            </span>
          ) : null}
          <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border/80 bg-muted/70 px-1.5 font-mono text-[11px] font-medium text-foreground shadow-2xs">
            {formatShortcutToken(token, mac)}
          </kbd>
        </Fragment>
      ))}
    </span>
  );
}
