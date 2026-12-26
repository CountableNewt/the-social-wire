"use client";

import { Toast } from "@base-ui/react/toast";
import { ToastList } from "@/components/shared/ToastList";
import { toastManager } from "@/lib/toast";

/** The single app-wide toast host. Mount once, before content that may announce on mount. */
export function Toaster() {
  return (
    <Toast.Provider toastManager={toastManager} limit={3}>
      <Toast.Portal>
        <Toast.Viewport
          data-slot="toaster"
          // Anchored to the top: the player, compose button and mobile navigation own the bottom edge.
          className="pointer-events-none fixed top-[calc(var(--environment-banner-height,0px)+env(safe-area-inset-top)+1rem)] right-4 z-[210] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none"
        >
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
