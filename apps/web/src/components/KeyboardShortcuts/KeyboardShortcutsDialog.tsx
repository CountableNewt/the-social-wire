"use client";

import { Fragment } from "react";
import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  isMacPlatform,
  KEYBOARD_SHORTCUT_GROUPS,
} from "@/lib/keyboardShortcuts";
import { ShortcutKeyCombo } from "./ShortcutKeyBadge";

type KeyboardShortcutsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function KeyboardShortcutsDialog({
  open,
  onOpenChange,
}: KeyboardShortcutsDialogProps) {
  const mac = isMacPlatform();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88svh,46rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <DialogHeader className="shrink-0 flex-row items-center justify-between border-b px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <Keyboard aria-hidden="true" className="size-4 text-muted-foreground" />
            <div className="flex flex-col gap-0.5">
              <DialogTitle>Keyboard Shortcuts</DialogTitle>
              <DialogDescription>
                Shortcuts pause automatically while typing. In regular browser tabs, use N if{" "}
                {mac ? "⌘+N" : "Ctrl+N"} opens a browser window.
              </DialogDescription>
            </div>
          </div>
          <DialogClose render={<Button variant="ghost" size="sm" />}>
            Done
          </DialogClose>
        </DialogHeader>

        <div className="grid min-h-0 gap-5 overflow-y-auto overscroll-contain p-4 sm:grid-cols-2">
          {KEYBOARD_SHORTCUT_GROUPS.map((group) => (
            <section
              key={group.id}
              aria-labelledby={`shortcuts-group-${group.id}`}
              className="flex flex-col gap-2"
            >
              <h3
                id={`shortcuts-group-${group.id}`}
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                {group.title}
              </h3>
              <ul className="divide-y divide-border/50 rounded-xl border border-border/60 bg-background/50">
                {group.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="min-w-0 text-foreground">{item.label}</span>
                    <span className="inline-flex shrink-0 items-center gap-1.5">
                      {item.combos.map((combo, comboIndex) => (
                        <Fragment key={`${item.id}-${comboIndex}`}>
                          {comboIndex > 0 ? (
                            <span className="text-[10px] text-muted-foreground">/</span>
                          ) : null}
                          <ShortcutKeyCombo
                            combo={combo}
                            mac={mac}
                            sequence={item.sequence}
                          />
                        </Fragment>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
