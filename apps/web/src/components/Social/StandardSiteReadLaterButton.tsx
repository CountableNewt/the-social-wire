"use client";

import { Bookmark, Check, LoaderCircle } from "lucide-react";
import { useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useEntryIsLatrSaved, useSaveReadLaterEntryMutation } from "@/hooks/useLatrSaved";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import type { StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";

export function StandardSiteReadLaterButton({ metadata }: { metadata: StandardSiteEmbed }) {
  const { session } = useAuth();
  const preferences = useAccountPreferences();
  const value = preferences.data?.value;
  if (!session) return null;
  if (preferences.isError && !preferences.data) {
    return <button type="button" className="text-xs underline" onClick={() => void preferences.refetch()}>
      Retry Read Later Preferences
    </button>;
  }
  return <SaveArticle
    key={JSON.stringify([session.did, metadata.articleUrl, value?.readLaterService, value?.readLaterConnections?.semble?.collectionUri])}
    metadata={metadata}
    ready={preferences.isSuccess}
  />;
}

function SaveArticle({ metadata, ready }: { metadata: StandardSiteEmbed; ready: boolean }) {
  // Rendering cards in a timeline must not fetch or migrate a viewer's bookmark library.
  const cached = useEntryIsLatrSaved(metadata.documentUri, metadata.articleUrl, { cacheOnly: true });
  const save = useSaveReadLaterEntryMutation({ confirmSlowSave: true });
  const submitting = useRef(false);
  const saved = save.isSuccess || cached;
  const Icon = save.isPending ? LoaderCircle : saved ? Check : Bookmark;
  const disabled = !ready || saved || save.isPending;
  return <>
    <button
      type="button"
      disabled={disabled}
      aria-busy={save.isPending}
      className="stansite-btn-recommend inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70"
      onClick={() => {
        if (disabled || submitting.current) return;
        submitting.current = true;
        save.mutate({
          entryId: metadata.documentUri,
          url: metadata.articleUrl,
          title: metadata.title,
          excerpt: metadata.description,
        }, { onError: () => { submitting.current = false; } });
      }}
    >
      <Icon aria-hidden="true" className={save.isPending ? "size-3.5 animate-spin" : "size-3.5"} />
      {save.isPending ? "Saving…" : saved ? "Saved" : "Read Later"}
    </button>
    {save.isError && !saved && <span role="alert" className="text-xs">Couldn’t save to Read Later. Please try again.</span>}
  </>;
}
