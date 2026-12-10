"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** DialogContent class for modal composers so the Folio is the sole outer surface. */
export const COMPOSER_DIALOG_CONTENT_CLASS =
  "max-h-[calc(100dvh-2rem)] w-full max-w-[min(calc(100%-1.5rem),31.25rem)] overflow-y-auto border-0 bg-transparent bg-none p-0 shadow-none backdrop-blur-none sm:max-w-[31.25rem]";

export function SocialComposerFolio({
  header,
  footer,
  children,
  className,
  sheetClassName,
}: {
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  sheetClassName?: string;
}) {
  return (
    <div className={cn("composer-folio flex w-full max-w-[31.25rem] min-w-0 flex-col gap-2.5 rounded-[22px] p-2.5 text-foreground", className)}>
      {header ? <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-0.5">{header}</div> : null}
      <div className={cn("composer-sheet flex min-w-0 flex-col gap-3 rounded-[12px] p-4", sheetClassName)}>
        {children}
      </div>
      {footer ? <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-0.5">{footer}</div> : null}
    </div>
  );
}
