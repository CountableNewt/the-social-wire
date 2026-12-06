"use client";

import { useState, type ReactNode } from "react";
import { useArticleModeration } from "@/contexts/ArticleModerationContext";
import { articleModeration } from "@/lib/articleModeration";
import { Button } from "@/components/ui/button";

export function ArticleModerationGate({ identity, contentLabels, children }: { identity: string; contentLabels?: string[]; children: ReactNode }) {
  const { preferences, ready, viewer } = useArticleModeration();
  const visibility = articleModeration(contentLabels, preferences);
  if (!contentLabels?.length) return children;
  if (!ready) return <p role="status" className="p-4 text-sm text-muted-foreground">Loading Content Preferences…</p>;
  if (visibility === "hide") return null;
  if (visibility === "show") return children;
  return <ArticleWarning key={JSON.stringify([identity, contentLabels, preferences, viewer])}>{children}</ArticleWarning>;
}

function ArticleWarning({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  return <div className="flex min-h-0 flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
      <p className="text-sm text-muted-foreground">Content Warning · Labeled by the Publisher</p>
      <Button variant="outline" size="sm" aria-expanded={revealed} onClick={() => setRevealed(value => !value)}>{revealed ? "Hide Content" : "Show Content"}</Button>
    </div>
    {revealed ? children : null}
  </div>;
}
