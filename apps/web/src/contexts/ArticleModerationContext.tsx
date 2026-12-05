"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import type { ArticleLabelPreferences } from "@/lib/articleModeration";

export const ArticleModerationContext = createContext<{ preferences?: ArticleLabelPreferences; ready: boolean; viewer?: string }>({ ready: true });

export function ArticleModerationProvider({ children }: { children: ReactNode }) {
  const account = useAccountPreferences();
  return <ArticleModerationContext value={{ preferences: account.data?.value.articleLabelPreferences, ready: !account.isPending && !account.isError || !account.isEnabled, viewer: account.data?.uri }}>
    {children}
  </ArticleModerationContext>;
}

export const useArticleModeration = () => useContext(ArticleModerationContext);
