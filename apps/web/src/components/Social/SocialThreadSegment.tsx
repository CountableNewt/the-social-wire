"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { useQueryClient } from "@tanstack/react-query";
import { useComposeLinkPreview } from "@/hooks/useComposeLinkPreview";
import { useComposeQuotedPost } from "@/hooks/useComposeQuotedPost";
import { postTextLength } from "@/lib/blueskyComposeClient";
import { composeLinkUrl, type ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import type { PeopleSuggestionActor } from "./SocialPeopleSuggestions";
import { SocialMarkdownComposer } from "./SocialMarkdownComposer";
import { SocialComposeLinkCard } from "./SocialComposeLinkCard";
import type { ComposerMedia } from "@/lib/composerMedia";
import { SocialMediaControls } from "./SocialMediaControls";
import { SocialComposerCharRing } from "./Composer/SocialComposerCharRing";
import { SocialComposerQuotePreview } from "./Composer/SocialComposerQuotePreview";
import { Button } from "@/components/ui/button";

function fallbackModeration(userDid?: string): ModerationOpts {
  return { userDid, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
}

export function SocialThreadSegment({ text, index, total, disabled, session, open, onChange, onMove, onDelete, registerPreview, registerQuote, onDetectedQuoteChange, removedUrl, rememberRemovedUrl, media, updateMedia, mediaDisabled, savedPreview, firstLabel: customFirstLabel, firstPlaceholder = "What's Happening?", preserveFirst = false, draftPicker, accountPicker, suggestionActor, beforeEditor, afterEditor, hasExplicitQuote = false, moderation }: {
  draftPicker?: ReactNode;
  accountPicker?: ReactNode;
  beforeEditor?: ReactNode;
  afterEditor?: ReactNode;
  hasExplicitQuote?: boolean;
  moderation?: ModerationOpts;
  suggestionActor?: PeopleSuggestionActor;
  firstLabel?: string; firstPlaceholder?: string; preserveFirst?: boolean;
  savedPreview?: ComposeLinkPreview;
  media?: ComposerMedia; updateMedia?: (change: (previous?: ComposerMedia) => ComposerMedia | undefined) => void; mediaDisabled?: boolean;
  text: string; index: number; total: number; disabled: boolean; session: OAuthSession | null | undefined; open: boolean;
  onChange: (text: string) => void; onMove: (direction: -1 | 1) => void; onDelete: () => void;
  removedUrl?: string; rememberRemovedUrl: (url: string | undefined) => void;
  registerPreview: (resolve: (() => Promise<ComposeLinkPreview | undefined>) | undefined) => void;
  registerQuote?: (resolve: (() => Promise<AppBskyFeedDefs.PostView | undefined>) | undefined) => void;
  onDetectedQuoteChange?: (post: AppBskyFeedDefs.PostView | undefined) => void;
}) {
  const terms = useSocialTerminology();
  const queryClient = useQueryClient();
  const firstLabel = customFirstLabel ?? `${terms.post} Text`;
  const intake = useRef<((files: File[]) => void) | undefined>(undefined);
  const cachedModeration = session?.did
    ? queryClient.getQueryData<{ moderation?: ModerationOpts }>(["blueskySocial", session.did, "catalog"])?.moderation
    : undefined;
  const effectiveModeration = moderation ?? suggestionActor?.moderation ?? cachedModeration ?? fallbackModeration(session?.did);
  const pastedQuote = useComposeQuotedPost(text, session, open && !hasExplicitQuote, { moderation: effectiveModeration });
  const link = useComposeLinkPreview(text, session, open && !media, removedUrl, pastedQuote.excludeLinkPreviewUrl);
  const saved = !media && savedPreview?.uri !== removedUrl && (!pastedQuote.excludeLinkPreviewUrl || savedPreview?.uri !== pastedQuote.excludeLinkPreviewUrl) ? savedPreview : undefined;
  const preview = link.preview ?? saved;
  const removeLink = () => { link.remove(); rememberRemovedUrl(preview?.uri ?? composeLinkUrl(text, pastedQuote.excludeLinkPreviewUrl)); };
  const onDetectedQuoteChangeRef = useRef(onDetectedQuoteChange);
  useLayoutEffect(() => {
    onDetectedQuoteChangeRef.current = onDetectedQuoteChange;
  });
  useEffect(() => {
    onDetectedQuoteChangeRef.current?.(pastedQuote.quote);
  }, [pastedQuote.quote]);
  useLayoutEffect(() => {
    registerPreview(async () => (link.needsResolution ? await link.resolve() : link.preview) ?? saved);
    registerQuote?.(async () => (pastedQuote.needsResolution ? await pastedQuote.resolve() : pastedQuote.quote));
    return () => {
      registerPreview(undefined);
      registerQuote?.(undefined);
    };
  });
  const { graphemes, bytes } = postTextLength(text);
  return <section className={`flex min-w-0 flex-col gap-3 ${index > 0 ? "border-t border-border/70 pt-3" : ""}`} aria-label={`${terms.post} ${index + 1}`} onDragOver={event => { if (!disabled && !mediaDisabled && event.dataTransfer.types.includes("Files")) event.preventDefault(); }} onDrop={event => { if (!disabled && !mediaDisabled && event.dataTransfer.files.length) { event.preventDefault(); intake.current?.(Array.from(event.dataTransfer.files)); } }} onPaste={event => { const files = Array.from(event.clipboardData.files); if (!disabled && !mediaDisabled && files.length) { event.preventDefault(); intake.current?.(files); } }}>
    {total > 1 ? <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted-foreground">{terms.post} {index + 1} of {total}</span><div className="flex gap-1">
      <Button type="button" variant="ghost" size="sm" disabled={disabled || index === 0 || (preserveFirst && index === 1)} onClick={() => onMove(-1)} aria-label={`Move ${terms.post} ${index + 1} Up`}>Move Up</Button>
      <Button type="button" variant="ghost" size="sm" disabled={disabled || index === total - 1 || (preserveFirst && index === 0)} onClick={() => onMove(1)} aria-label={`Move ${terms.post} ${index + 1} Down`}>Move Down</Button>
      <Button type="button" variant="ghost" size="sm" disabled={disabled || (preserveFirst && index === 0)} onClick={onDelete} aria-label={`Delete ${terms.post} ${index + 1}`}>Delete</Button>
    </div></div> : null}
    {beforeEditor}
    {accountPicker}
    <SocialMarkdownComposer controls={draftPicker} suggestionActor={suggestionActor} label={index === 0 ? firstLabel : `${terms.post} ${index + 1} Text`} autoFocus={index === 0} value={text} disabled={disabled} onChange={onChange} rows={total > 1 ? 4 : 5} placeholder={index === 0 ? firstPlaceholder : "Continue Your Thread…"} />
    {afterEditor}
    {!afterEditor && pastedQuote.loading ? <p role="status" className="text-xs text-muted-foreground">Loading Quoted {terms.post}…</p> : null}
    {!afterEditor && pastedQuote.quote ? <SocialComposerQuotePreview post={pastedQuote.quote} moderation={effectiveModeration} onRemove={pastedQuote.remove} disabled={disabled} /> : null}
    {updateMedia ? <SocialMediaControls characterCount={graphemes} media={media} update={updateMedia} session={session} disabled={disabled || !!mediaDisabled} hasLink={!!preview || link.loading} removeLink={removeLink} registerIntake={intake} /> : <SocialComposerCharRing className="self-end" count={graphemes} />}
    <SocialComposeLinkCard preview={preview} loading={!saved && link.loading} unavailable={!saved && link.unavailable} remove={removeLink} disabled={disabled} />
    {bytes > 3000 ? <p className="text-sm text-destructive">{index === 0 ? firstLabel : `${terms.post} Text`} Exceeds the Size Limit</p> : null}
  </section>;
}
