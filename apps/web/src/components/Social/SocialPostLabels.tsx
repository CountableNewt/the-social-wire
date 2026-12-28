"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import type { AppBskyFeedDefs } from "@atproto/api";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { localizedSocialLabel } from "@/lib/socialModerationClient";
import { socialPostLabels, type SocialPostLabel } from "@/lib/socialPostLabels";
import type { SocialModerationOpts } from "@/lib/socialModerationTypes";
import { isDevDebugUiEnabled } from "@/lib/appEnv";
import { SocialLabelerAvatar } from "./SocialLabelerAvatar";

export function SocialPostLabelsDialog({
  labels,
  open,
  onOpenChange,
  children,
}: {
  labels: readonly SocialPostLabel[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const terms = useSocialTerminology();
  const languages = typeof navigator === "undefined" ? ["en"] : navigator.languages;
  const showDid = isDevDebugUiEnabled();
  return <Dialog open={open} onOpenChange={onOpenChange}>
    {children}
    <DialogContent className="sm:max-w-lg">
      <DialogTitle>{terms.post} Labels</DialogTitle>
      <DialogDescription>Labels applied to this {terms.post} or its author.</DialogDescription>
      <div className="max-h-[60dvh] space-y-4 overflow-y-auto">
        {labels.map(label => {
          const text = localizedSocialLabel(label.definition, languages);
          return <section key={label.key} className="space-y-1">
            <h3 className="text-sm font-semibold">{text.name}</h3>
            <p className="whitespace-pre-wrap break-words text-sm">{text.description}</p>
            <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
              <SocialLabelerAvatar avatar={label.avatar} className="size-8 bg-muted" />
              <div className="min-w-0 space-y-0.5">
                <p className="break-words">{label.self ? "Applied by the Author" : "Labeler"}: <span className="font-medium text-foreground">{label.displayName || label.handle || (label.self ? `${terms.post} Author` : "Unknown Labeler")}</span></p>
                {label.handle ? <p className="break-all">@{label.handle}</p> : null}
                {showDid ? <p className="break-all">{label.source}</p> : null}
              </div>
            </div>
          </section>;
        })}
      </div>
      <Link href="/me/settings#social-moderation" className="text-sm text-primary hover:underline">Manage Labelers</Link>
    </DialogContent>
  </Dialog>;
}

export function SocialPostLabels({
  post,
  moderation,
  excludeKeys,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: SocialModerationOpts;
  excludeKeys?: ReadonlySet<string>;
}) {
  const [open, setOpen] = useState(false);
  const allLabels = socialPostLabels(post, moderation);
  const visibleLabels = excludeKeys?.size ? allLabels.filter(label => !excludeKeys.has(label.key)) : allLabels;
  if (!visibleLabels.length) return null;
  const languages = typeof navigator === "undefined" ? ["en"] : navigator.languages;
  return <SocialPostLabelsDialog labels={allLabels} open={open} onOpenChange={setOpen}>
    <div className="flex flex-wrap gap-2">
      {visibleLabels.slice(0, 2).map(label => <button key={label.key} type="button" className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs text-muted-foreground hover:bg-muted" onClick={event => { event.stopPropagation(); setOpen(true); }}>
        <SocialLabelerAvatar avatar={label.avatar} />{localizedSocialLabel(label.definition, languages).name}
      </button>)}
      {visibleLabels.length > 2 ? <button type="button" className="rounded-full border px-2 py-1 text-xs text-muted-foreground hover:bg-muted" onClick={event => { event.stopPropagation(); setOpen(true); }}>+{visibleLabels.length - 2} {visibleLabels.length === 3 ? "Label" : "Labels"}</button> : null}
    </div>
  </SocialPostLabelsDialog>;
}
