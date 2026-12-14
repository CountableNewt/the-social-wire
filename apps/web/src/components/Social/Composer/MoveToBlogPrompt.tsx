"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { syncArticleDraft } from "@/lib/articles/articleDraftSync";
import { sameArticleDraftContent } from "@/lib/articles/articleDraftPublicationGuard";
import type { ArticleDraft } from "@/lib/articles/articleDraftTypes";
import { createThreadArticleDraft, keepsThreadBackup, threadWordCount } from "@/lib/articles/threadArticleDraft";
import type { ThreadSegment } from "@/lib/blueskyThreadClient";

type Props = {
  ownerDid: string;
  contextUrl?: string;
  hasQuote?: boolean;
  segments: ThreadSegment[];
  disabled: boolean;
  checkpoint: () => Promise<void>;
  clear: () => Promise<void>;
  setMoving: (moving: boolean) => void;
  close: () => void;
};

export function MoveToBlogPrompt(props: Props) {
  const { segments } = props;
  const [dismissed, setDismissed] = useState(false);
  const count = useMemo(() => !dismissed && segments.length > 1 ? threadWordCount(segments) : 0, [dismissed, segments]);
  if (count <= 300) return null;
  return <BlogOffer {...props} count={count} dismiss={() => setDismissed(true)} />;
}

function BlogOffer({ ownerDid, contextUrl, hasQuote, segments, disabled, checkpoint, clear, setMoving, close, count, dismiss }: Props & { count: number; dismiss: () => void }) {
  const router = useRouter();
  const { getOAuthSession } = useAuth();
  const [error, setError] = useState<string>();
  const saved = useRef<{ source: ThreadSegment[]; draft: ArticleDraft } | undefined>(undefined);
  const keep = hasQuote || keepsThreadBackup(segments);
  const latest = useRef(segments);
  useLayoutEffect(() => { latest.current = segments; }, [segments]);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  const lock = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function move() {
    if (disabled || lock.current) return;
    const actor = getOAuthSession();
    if (!actor || actor.did !== ownerDid) { setError("Sign in again before moving this thread."); return; }
    const current = () => mounted.current && latest.current === segments && getOAuthSession() === actor;
    lock.current = true;
    setMoving(true);
    setSaving(true);
    setError(undefined);
    try {
      await checkpoint();
      if (!current()) throw new Error("Account changed");
      if (saved.current?.source !== segments) {
        saved.current = { source: segments, draft: await createThreadArticleDraft(ownerDid, segments, contextUrl) };
      }
      const { draft } = saved.current;
      const assertCurrentActor = () => { if (!current()) throw new Error("Account changed"); };
      assertCurrentActor();
      const synced = await syncArticleDraft({ session: actor, viewerDid: ownerDid, assertCurrentActor }, draft.id);
      assertCurrentActor();
      if (!synced || !sameArticleDraftContent(draft, synced)) throw new Error("Draft changed");
      if (!keep) {
        try { await clear(); }
        catch {
          setError("Your article was saved, but the thread could not be removed. Check Drafts before retrying.");
          return;
        }
      }
      assertCurrentActor();
      router.push(`/articles?draft=${encodeURIComponent(draft.id)}`);
      close();
    } catch {
      if (mounted.current) setError(saved.current
        ? "The article is saved in this browser. Your thread will stay until private sync succeeds."
        : "Couldn’t save the article. Your thread is still here.");
    } finally {
      lock.current = false;
      setMoving(false);
      if (mounted.current) setSaving(false);
    }
  }

  return <aside className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm" aria-label="Move Thread to Blog">
    <p>This thread is {count} words. Continue in your personal article drafts?</p>
    <p className="text-xs text-muted-foreground">{keep
      ? "Some attachments or embeds can’t transfer. Your original thread will stay saved alongside the article."
      : "Your original thread draft will be removed after the article syncs. Nothing will be published."}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" disabled={disabled || saving} onClick={move}>{saving ? "Saving…" : "Move to Blog"}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={disabled || saving} onClick={dismiss}>Keep Writing Thread</Button>
    </div>
  </aside>;
}
