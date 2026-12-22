"use client";

import { Toast } from "@base-ui/react/toast";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { toast as toasts, type ToastData } from "@/lib/toast";
import { cn } from "@/lib/utils";

const ICONS = {
  success: <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />,
  error: <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />,
  info: <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />,
};

export function ToastCard({ toast }: { toast: Toast.Root.ToastObject<ToastData> }) {
  const action = toast.data?.action;
  const actionClassName = cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-2");
  const close = () => toasts.close(toast.id);

  return (
    <Toast.Root
      toast={toast}
      // The card is a non-blocking notice, not a dialog.
      role="group"
      aria-modal={undefined}
      swipeDirection={["up", "right"]}
      data-slot="toast"
      className={cn(
        "pointer-events-auto relative w-full rounded-2xl border bg-popover p-3 pr-11 text-sm text-popover-foreground shadow-lg outline-none",
        "translate-x-(--toast-swipe-movement-x) translate-y-(--toast-swipe-movement-y) transition-[opacity,translate] duration-200 data-swiping:transition-none motion-reduce:transition-none",
        "data-starting-style:-translate-y-2 data-starting-style:opacity-0 data-ending-style:opacity-0 data-limited:hidden",
        "focus-visible:ring-3 focus-visible:ring-ring/45",
        toast.type === "error" && "border-destructive/40",
      )}
    >
      <Toast.Content className="flex items-start gap-2.5">
        {ICONS[toast.type as keyof typeof ICONS] ?? ICONS.info}
        <div className="min-w-0 flex-1 wrap-anywhere">
          <Toast.Title render={<p />} className="font-medium" />
          <Toast.Description render={<div />} className="mt-0.5 text-muted-foreground" />
          {action ? "href" in action
            ? <Link href={action.href} className={actionClassName} onClick={close}>{action.label}</Link>
            : <button type="button" className={actionClassName} onClick={() => { close(); action.onClick(); }}>{action.label}</button>
            : null}
        </div>
      </Toast.Content>
      <Toast.Close
        aria-label="Dismiss Notification"
        // Cards are listed in full rather than collapsed, so the control is always usable.
        aria-hidden={false}
        className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <X aria-hidden="true" className="size-4" />
      </Toast.Close>
    </Toast.Root>
  );
}
