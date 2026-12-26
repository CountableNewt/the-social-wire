"use client";

import { Toast } from "@base-ui/react/toast";
import { ToastCard } from "@/components/shared/ToastCard";
import type { ToastData } from "@/lib/toast";

export function ToastList() {
  const { toasts } = Toast.useToastManager<ToastData>();
  return toasts.map(toast => <ToastCard key={toast.id} toast={toast} />);
}
