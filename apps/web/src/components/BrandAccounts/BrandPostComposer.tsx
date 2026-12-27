"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { missingMediaAlt, type ComposerMedia } from "@/lib/composerMedia";
import { validThreadText } from "@/lib/blueskyThreadClient";
import { SocialMediaControls } from "@/components/Social/SocialMediaControls";
import { useComposeLinkPreview } from "@/hooks/useComposeLinkPreview";
import { useComposeQuotedPost } from "@/hooks/useComposeQuotedPost";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { SocialComposeLinkCard } from "@/components/Social/SocialComposeLinkCard";
import { SocialComposerQuotePreview } from "@/components/Social/Composer/SocialComposerQuotePreview";
import { useRef, useState, type ReactNode } from "react";
import { XIcon } from "lucide-react";
import { moderateProfile, type AppBskyActorDefs, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { postTextLength } from "@/lib/blueskyComposeClient";
import { Avatar } from "@/components/shared/Avatar";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { SocialMarkdownComposer } from "@/components/Social/SocialMarkdownComposer";
import { COMPOSER_DIALOG_CONTENT_CLASS, SocialComposerFolio } from "@/components/Social/Composer/SocialComposerFolio";
import { SocialComposerReplyTarget } from "@/components/Social/Composer/SocialComposerReplyTarget";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";

export type BrandComposerDraft = { text: string; setText: (text: string) => void; media?: ComposerMedia; updateMedia: (change: (previous?: ComposerMedia) => ComposerMedia | undefined) => void };

export function BrandPostComposer({ ownerDid, session, moderation, profile, parent, pending, publish, close, assertCurrentActor, inline = false, scheduling, draft, showIdentity = true }: { draft?: BrandComposerDraft; showIdentity?: boolean; scheduling?: { scheduled: boolean; controls: ReactNode; submitLabel: string; pendingLabel: string; valid: boolean }; inline?: boolean; ownerDid: string; session: OAuthSession; moderation: ModerationOpts; profile: AppBskyActorDefs.ProfileViewDetailed | undefined; parent?: AppBskyFeedDefs.PostView; pending: boolean; publish: (text: string, linkPreview?: ComposeLinkPreview, media?: ComposerMedia, quoteTo?: AppBskyFeedDefs.PostView) => Promise<void>; close: () => void; assertCurrentActor: () => void }) {
  const terms = useSocialTerminology();
  const [localText, setLocalText] = useState("");
  const text = draft?.text ?? localText;
  const setText = draft?.setText ?? setLocalText;
  const intake = useRef<((files: File[]) => void) | undefined>(undefined);
  const [localMedia, setLocalMedia] = useState<ComposerMedia>();
  const media = draft ? draft.media : localMedia;
  const updateMedia = draft?.updateMedia ?? setLocalMedia;
  const pastedQuote = useComposeQuotedPost(text, session, true, { moderation });
  const link = useComposeLinkPreview(text, session, !media, undefined, pastedQuote.excludeLinkPreviewUrl);
  const [error, setError] = useState<string>();
  const length = postTextLength(text);
  const profileDecision = profile ? moderateProfile(profile, moderation) : undefined;
  const avatarAllowed = profileDecision && !["filter", "blur", "noOverride"].some(flag => profileDecision.ui("avatar")[flag as "filter" | "blur" | "noOverride"]);
  const nameAllowed = profileDecision && !["filter", "blur", "noOverride"].some(flag => profileDecision.ui("displayName")[flag as "filter" | "blur" | "noOverride"]);
  const [altWarning, setAltWarning] = useState(false);
  const photosDisabled = pending || !!scheduling?.scheduled;
  const submitDisabled = pending || link.loading || pastedQuote.loading || !validThreadText(text, media, !!pastedQuote.quote) || (!!scheduling?.scheduled && !!media) || scheduling?.valid === false;
  async function submit(allowMissingAlt = false) {
    if (submitDisabled) return;
    if (!allowMissingAlt && missingMediaAlt(media)) {
      setAltWarning(true);
      return;
    }
    setAltWarning(false);
    setError(undefined);
    try {
      const quoteTo = pastedQuote.needsResolution ? await pastedQuote.resolve() : pastedQuote.quote;
      await publish(text, link.preview, media, quoteTo);
      close();
    } catch (failure) { setError(failure instanceof Error ? failure.message : `This ${terms.post} Could Not Be Published.`); }
  }
  const content = <>
    {showIdentity ? <div className="flex items-center gap-2">
      <Avatar src={avatarAllowed ? socialHttpsUrl(profile?.avatar) : undefined} alt="" size={30} />
      <p className="min-w-0 break-all text-xs font-medium">{nameAllowed && profile?.displayName || (profile?.handle ? `@${profile.handle}` : "Delegated Account")}
        {nameAllowed && profile?.displayName && profile.handle ? <span className="block font-normal text-muted-foreground">@{profile.handle}</span> : null}
      </p>
    </div> : null}
    {parent ? <SocialComposerReplyTarget post={parent} moderation={moderation} /> : null}
    <form className="min-w-0 space-y-3"
      onPaste={event => {
        const files = Array.from(event.clipboardData.files);
        if (!photosDisabled && files.length) { event.preventDefault(); intake.current?.(files); }
      }}
      onDragOver={event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        if (!photosDisabled) intake.current?.(Array.from(event.dataTransfer.files));
      }}
      onKeyDown={handlePostComposerShortcut} onSubmit={event => { event.preventDefault(); void submit(); }}>
      <SocialMarkdownComposer label={`Delegated ${terms.post} Text`} autoFocus value={text} onChange={setText} disabled={pending} placeholder={`Write a ${terms.post}…`} suggestionActor={{ ownerDid, session, moderation, assertCurrentActor }} />
      {pastedQuote.loading ? <p role="status" className="text-xs text-muted-foreground">Loading Quoted {terms.post}…</p> : null}
      {pastedQuote.quote ? <SocialComposerQuotePreview post={pastedQuote.quote} moderation={moderation} onRemove={pastedQuote.remove} disabled={pending} /> : null}
      <SocialMediaControls characterCount={length.graphemes} registerIntake={intake} media={media} update={updateMedia} session={session} disabled={photosDisabled} hasLink={!!link.preview || link.loading} removeLink={link.remove} />
      <SocialComposeLinkCard {...link} disabled={pending} />
      {altWarning && missingMediaAlt(media) ? <div role="alert" className="rounded-xl border p-3 text-sm">
        <p>Some Attachments Have No Alt Text. Add Descriptions Before Posting.</p>
        <Button type="button" variant="outline" onClick={() => setAltWarning(false)}>Add Descriptions</Button>
        <Button type="button" disabled={submitDisabled} onClick={() => void submit(true)}>Post Without Descriptions</Button>
      </div> : null}
      {scheduling?.controls}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-3">
        <DialogClose disabled={pending} className="rounded-full border border-border/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">Cancel</DialogClose>
        <Button type="submit" className="rounded-full px-4" disabled={submitDisabled}>{pending ? scheduling?.pendingLabel || "Publishing…" : scheduling?.submitLabel || (parent ? "Post Reply" : "Post")}</Button>
      </div>
    </form>
  </>;
  if (inline) return content;
  return <Dialog open onOpenChange={value => { if (!value && !pending) close(); }}>
    <DialogContent showCloseButton={false} className={COMPOSER_DIALOG_CONTENT_CLASS}>
      <SocialComposerFolio
        header={
          <>
            <div className="min-w-0">
              <DialogTitle className="text-sm font-semibold">{parent ? "Reply as Delegated Account" : "Compose as Delegated Account"}</DialogTitle>
              <DialogDescription className="text-xs">Publishing as {profile?.handle ? `@${profile.handle}` : "the delegated account"}</DialogDescription>
            </div>
            {!pending ? <DialogClose aria-label="Close" className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground"><XIcon className="size-4" /></DialogClose> : null}
          </>
        }
      >
        {content}
      </SocialComposerFolio>
    </DialogContent>
  </Dialog>;
}
