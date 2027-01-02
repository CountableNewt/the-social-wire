"use client";

import { Archive, Bookmark, Check, LoaderCircle } from "lucide-react";
import { useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useArticleBookmarkStatus, useSaveReadLaterEntryMutation } from "@/hooks/useLatrSaved";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import type { StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";
import { toast } from "@/lib/toast";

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
  const { checking, label, usingSemble } = useArticleBookmarkStatus(metadata.documentUri, metadata.articleUrl, ready);
  const save = useSaveReadLaterEntryMutation({ confirmSlowSave: true });
  const submitting = useRef(false);
  const toastId = `read-later-${metadata.documentUri}`;
  const saved = label ?? (usingSemble && save.isSuccess ? "Saved" : null);
  const Icon = save.isPending ? LoaderCircle : saved === "Archived" ? Archive : saved ? Check : Bookmark;
  const disabled = !ready || checking || !!saved || save.isPending;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={checking || save.isPending}
      className="stansite-btn-recommend inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70"
      onClick={() => {
        if (disabled || submitting.current) return;
        submitting.current = true;
        toast.close(toastId);
        save.mutate({
          entryId: metadata.documentUri,
          url: metadata.articleUrl,
          title: metadata.title,
          excerpt: metadata.description,
        }, { onSettled: () => { submitting.current = false; }, onError: () => {
          toast.error("Couldn’t Save to Read Later", { id: toastId, description: "Please try again." });
        } });
      }}
    >
      <Icon aria-hidden="true" className={save.isPending ? "size-3.5 animate-spin" : "size-3.5"} />
      {save.isPending ? "Saving…" : saved ?? "Read Later"}
    </button>
  );
}
