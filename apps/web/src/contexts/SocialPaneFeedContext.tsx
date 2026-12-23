"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { SocialFeed } from "@/lib/blueskySocialClient";

export interface SocialPaneFeedContextValue {
  feed: SocialFeed;
  selectFeed: (feed: SocialFeed) => void;
}

const SocialPaneFeedContext = createContext<SocialPaneFeedContextValue | null>(null);

/**
 * Allows a Social Home column pane and its companion SocialFeeds sidebar
 * to select custom feeds locally without mutating the browser URL.
 */
export function SocialPaneFeedProvider({
  feed,
  selectFeed,
  children,
}: SocialPaneFeedContextValue & { children: ReactNode }) {
  return (
    <SocialPaneFeedContext.Provider value={{ feed, selectFeed }}>
      {children}
    </SocialPaneFeedContext.Provider>
  );
}

export function useSocialPaneFeed(): SocialPaneFeedContextValue | null {
  return useContext(SocialPaneFeedContext);
}
