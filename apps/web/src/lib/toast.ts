import { Toast } from "@base-ui/react/toast";
import type { ReactNode } from "react";

export type ToastTone = "success" | "error" | "info";

export type ToastAction = { label: string } & ({ onClick: () => void } | { href: string });

export interface ToastData {
  action?: ToastAction;
}

export interface ToastOptions {
  /** Reuse an ID to replace an earlier toast instead of stacking another card. */
  id?: string;
  description?: ReactNode;
  action?: ToastAction;
  /** Milliseconds before auto-dismiss. Use `0` to keep the card until it is dismissed. */
  timeout?: number;
  onClose?: () => void;
}

const DEFAULT_TIMEOUTS: Record<ToastTone, number> = { success: 5_000, info: 5_000, error: 10_000 };

/** Rendered by the root `Toaster`; callable from components, hooks and plain functions. */
export const toastManager = Toast.createToastManager<ToastData>();

function show(tone: ToastTone, title: ReactNode, { id, description, action, timeout, onClose }: ToastOptions = {}) {
  // Every field is explicit so reusing an ID never keeps content from the earlier toast.
  return toastManager.add({
    id,
    title,
    description,
    onClose,
    type: tone,
    timeout: timeout ?? DEFAULT_TIMEOUTS[tone],
    priority: tone === "error" ? "high" : "low",
    data: { action },
  });
}

/** Transient outcomes of a user action. Loading, validation and page errors stay inline. */
export const toast = {
  success: (title: ReactNode, options?: ToastOptions) => show("success", title, options),
  error: (title: ReactNode, options?: ToastOptions) => show("error", title, options),
  info: (title: ReactNode, options?: ToastOptions) => show("info", title, options),
  close: (id: string) => toastManager.close(id),
  closeAll: () => toastManager.close(),
};
