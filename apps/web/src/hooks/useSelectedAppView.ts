"use client";

import { useSyncExternalStore } from "react";
import { BLUESKY_APPVIEW, getSelectedAppView, subscribeAppViewChange, type AppViewConfig } from "@/lib/appViewSelection";

export function useSelectedAppView(): AppViewConfig {
  return useSyncExternalStore(subscribeAppViewChange, getSelectedAppView, () => BLUESKY_APPVIEW);
}
