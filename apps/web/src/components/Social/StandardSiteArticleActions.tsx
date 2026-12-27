"use client";

import { Check, Plus, Star } from "lucide-react";
import { useStandardSiteArticleActions } from "@/hooks/useStandardSiteArticleActions";
import type { StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";
import { toast } from "@/lib/toast";
import { StandardSiteReadLaterButton } from "./StandardSiteReadLaterButton";
import { StandardSiteArticleCard } from "./StandardSiteArticleCard";

export function StandardSiteArticleActions({
  metadata,
  thumb,
  anchorUrl,
}: {
  metadata: StandardSiteEmbed;
  thumb?: string;
  anchorUrl?: string;
}) {
  const toastId = `article-action-${metadata.documentUri}`;
  const {
    isSubscribed,
    isRecommended,
    disabled,
    recommendDisabled,
    viewerError,
    retryViewer,
    toggleSubscription,
    toggleRecommendation,
  } = useStandardSiteArticleActions(metadata, error => {
    toast.error("Unable to Update Article", { id: toastId, description: error.message });
  });

  const headerActions = (
    <button
      type="button"
      aria-pressed={isSubscribed}
      disabled={disabled}
      onClick={() => { toast.close(toastId); toggleSubscription(); }}
      className="stansite-btn-on-accent-solid inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-55"
    >
      {isSubscribed ? (
        <Check className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Plus className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      {isSubscribed ? "Subscribed" : "Subscribe"}
    </button>
  );

  const footerActions = (
    <button
      type="button"
      aria-pressed={isRecommended}
      disabled={recommendDisabled}
      onClick={() => { toast.close(toastId); toggleRecommendation(); }}
      className="stansite-btn-recommend inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-55"
    >
      <Star className={`size-3.5 shrink-0 ${isRecommended ? "fill-current" : ""}`} aria-hidden="true" />
      {isRecommended ? "Recommended" : "Recommend"}
    </button>
  );

  const statusNotice = viewerError ? (
    <div className="flex w-full flex-wrap items-center gap-2 pt-1 text-xs">
      <button type="button" onClick={retryViewer} className="underline underline-offset-2">
        Retry Article Actions
      </button>
    </div>
  ) : null;

  return (
    <StandardSiteArticleCard
      metadata={metadata}
      thumb={thumb}
      anchorUrl={anchorUrl}
      headerActions={headerActions}
      readLaterAction={<StandardSiteReadLaterButton metadata={metadata} />}
      footerActions={footerActions}
      statusNotice={statusNotice}
    />
  );
}
