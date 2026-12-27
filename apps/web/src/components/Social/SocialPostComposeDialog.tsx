"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { AppBskyFeedDefs, moderateProfile, type ModerationOpts } from "@atproto/api";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Plus, XIcon } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useComposerDraft } from "@/hooks/useComposerDraft";
import { socialPostUrl } from "./socialUrls";
import { MoveToBlogPrompt } from "./Composer/MoveToBlogPrompt";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts, useBrandAccountSession } from "@/hooks/useBrandAccounts";
import { getStoredOAuthDid } from "@/lib/auth";
import { createBlueskyPost } from "@/lib/blueskyComposeClient";
import { getBlueskyPostThread } from "@/lib/blueskyPostClient";
import { getBlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { newThreadPublication, publishBlueskyThread, validThreadText, type ThreadPublication, type ThreadSegment } from "@/lib/blueskyThreadClient";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { missingMediaAlt } from "@/lib/composerMedia";
import { replaceSocialDraftMedia } from "@/lib/socialDraftConversion";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { refreshSocialPostQueries } from "@/lib/socialPostRefresh";
import { composerErrorMessage } from "@/lib/composerErrorMessage";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { COMPOSER_DIALOG_CONTENT_CLASS, SocialComposerFolio } from "./Composer/SocialComposerFolio";
import { SocialComposerQuotePreview } from "./Composer/SocialComposerQuotePreview";
import { SocialComposerReplyTarget } from "./Composer/SocialComposerReplyTarget";
import { SocialComposeAccountPicker } from "./SocialComposeAccountPicker";
import { SocialThreadSegment } from "./SocialThreadSegment";
import { SocialThreadActorSegment } from "./SocialThreadActorSegment";
import { createThreadActorResolver } from "@/lib/threadActorResolver";
import { moderateSocialPost } from "./socialModeration";

type ComposeProps = {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  mode: "reply" | "quote";
  trigger?: (openComposer: () => void, disabled: boolean) => ReactNode;
  initialActor?: string;
  onClose?: () => void;
};

export function SocialPostComposeDialog(props: ComposeProps) {
  const { session } = useAuth();
  return <SocialAccountPostComposeDialog key={`${session?.did ?? ""}:${props.post.uri}:${props.mode}:${props.initialActor ?? ""}`} {...props} />;
}

function SocialAccountPostComposeDialog({ post, moderation, mode, trigger, initialActor, onClose }: ComposeProps) {
  const terms = useSocialTerminology();
  const { session, getOAuthSession } = useAuth();
  const cache = useQueryClient();
  const [open, setOpen] = useState(!!initialActor);
  const [pending, setPending] = useState(false);
  const stopRefresh = useRef<(() => void) | undefined>(undefined);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; stopRefresh.current?.(); };
  }, []);
  const identity = moderateProfile(post.author, moderation).ui("displayName");
  const recipient = identity.filter || identity.blur || identity.noOverride ? "Account" : `@${post.author.handle}`;
  const quote = mode === "quote";
  const disabled = !session || moderation.userDid !== session.did || (quote ? post.viewer?.embeddingDisabled : post.viewer?.replyDisabled) || !validateSocialPostRecord(post.record).success;

  function changeOpen(value: boolean) {
    if (pending) return;
    setOpen(value);
    if (!value) onClose?.();
  }

  function finish(ownerDid: string, actorDids: string[]) {
    setPending(false);
    setOpen(false);
    if (actorDids.includes(ownerDid)) {
      stopRefresh.current?.();
      stopRefresh.current = refreshSocialPostQueries(cache, ownerDid, () => active.current && getStoredOAuthDid() === ownerDid && getOAuthSession()?.did === ownerDid);
    }
    for (const actorDid of new Set(actorDids)) {
      if (actorDid === ownerDid) continue;
      void cache.invalidateQueries({ queryKey: ["brandAccounts", ownerDid, actorDid] });
    }
    onClose?.();
  }

  return <>
    <Dialog open={open} onOpenChange={changeOpen}>
      {trigger?.(() => { if (!disabled) changeOpen(true); }, !!disabled)}
      <DialogContent className={COMPOSER_DIALOG_CONTENT_CLASS} showCloseButton={false}>
        <SocialComposerFolio
          header={
            <>
              <div className="min-w-0">
                <DialogTitle className="text-sm font-semibold">{quote ? `Quote ${terms.post}` : "Reply"}</DialogTitle>
                <DialogDescription className="text-xs">{quote ? "Quoting" : "Replying To"} {recipient}</DialogDescription>
              </div>
              {!pending ? <DialogClose aria-label="Close" className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground"><XIcon className="size-4" /></DialogClose> : null}
            </>
          }
        >
        {open && session ? <PostComposerEditor ownerDid={session.did} initialActor={initialActor} post={post}
          moderation={moderation} mode={mode} pending={pending} setPending={setPending}
          close={() => { setOpen(false); onClose?.(); }} finish={actorDids => finish(session.did, actorDids)} /> : null}
        </SocialComposerFolio>
      </DialogContent>
    </Dialog>
  </>;
}

type EditorProps = Pick<ComposeProps, "post" | "moderation" | "mode" | "initialActor"> & {
  ownerDid: string;
  pending: boolean;
  setPending: (pending: boolean) => void;
  close: () => void;
  finish: (actorDids: string[]) => void;
};

function PostComposerEditor({ post, moderation, mode, ownerDid, initialActor, pending, setPending, close, finish }: EditorProps) {
  const terms = useSocialTerminology();
  const accounts = useBrandAccounts(ownerDid);
  const { getOAuthSession } = useAuth();
  const [segments, setSegments] = useState<ThreadSegment[]>([{ id: "first", text: "", actorDid: initialActor ?? ownerDid }]);
  const actorDid = segments[0].actorDid ?? initialActor ?? ownerDid;
  const personal = actorDid === ownerDid;
  const available = personal || accounts.includes(actorDid);
  const connection = useBrandAccountSession(ownerDid, actorDid, !personal && available);
  const oauth = personal ? getOAuthSession() : connection.session;
  const quote = mode === "quote";
  const needsActorTarget = !personal || moderation.userDid !== actorDid;
  const active = useRef(false);
  const busy = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function assertCurrentAccount() {
    if (!active.current || getStoredOAuthDid() !== ownerDid || oauth?.did !== actorDid ||
      (personal && getOAuthSession() !== oauth)) throw new Error("Your account changed. Please reopen the composer.");
    if (!personal) connection.assertCurrentActor();
  }

  const catalog = useQuery({
    queryKey: personal ? ["notificationReplyCatalog", ownerDid] : ["brandAccounts", ownerDid, actorDid, connection.generation, "catalog"],
    enabled: needsActorTarget && available && oauth?.did === actorDid,
    queryFn: async ({ signal }) => {
      assertCurrentAccount();
      const result = await getBlueskySocialCatalog(oauth!, signal, { includeFeeds: false });
      assertCurrentAccount();
      return result;
    },
    retry: false,
  });
  const actorModeration = needsActorTarget ? catalog.data?.moderation : moderation;

  const [moving, setMoving] = useState(false);
  const [locked, setLocked] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [discardRequested, setDiscardRequested] = useState(false);
  const [altWarning, setAltWarning] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<string>();
  const [error, setError] = useState<string>();
  const previewResolvers = useRef(new Map<string, () => Promise<ComposeLinkPreview | undefined>>());
  const quoteResolvers = useRef(new Map<string, () => Promise<AppBskyFeedDefs.PostView | undefined>>());
  const [detectedQuotes, setDetectedQuotes] = useState<Record<string, boolean>>({});
  const publication = useRef<ThreadPublication | undefined>(undefined);
  const context = initialActor ? `${mode}:${initialActor}:${post.uri}` : `${mode}:${post.uri}`;
  const draft = useComposerDraft(ownerDid, context, segments, publication, restored => {
    const fallbackActor = publication.current?.did ?? initialActor ?? ownerDid;
    setSegments(restored.map(segment => ({ ...segment, actorDid: segment.actorDid ?? fallbackActor })));
    if (publication.current?.segments.some(item => item.attempted)) {
      setLocked(true);
    }
    setCompleted(publication.current?.segments.filter(item => item.result).length ?? 0);
  });
  const valid = segments.every((segment, index) => (!segment.actorDid || segment.actorDid === ownerDid || accounts.includes(segment.actorDid)) && validThreadText(segment.text, segment.media, (index === 0 && quote) || !!detectedQuotes[segment.id]));
  const thread = segments.length > 1;
  const disabled = pending || locked || !draft.loaded;

  function updateSegment(id: string, update: (segment: ThreadSegment) => ThreadSegment) {
    setSegments(previous => previous.map(segment => segment.id === id ? update(segment) : segment));
  }

  function moveSegment(index: number, direction: -1 | 1) {
    setSegments(previous => {
      const next = [...previous];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      return next;
    });
  }

  async function publish(allowMissingAlt = false) {
    if (busy.current || !valid || !available || !draft.loaded || actorModeration?.userDid !== actorDid || catalog.isError) return;
    if (!allowMissingAlt && !publication.current?.segments.some(item => item.attempted) && segments.some(segment => missingMediaAlt(segment.media))) {
      setAltWarning(true);
      return;
    }
    setAltWarning(false);
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
      assertCurrentAccount();
      if (!publication.current) {
        let target = post;
        if (needsActorTarget) {
          const { thread: targetThread } = await getBlueskyPostThread({ session: oauth, moderation: actorModeration, uri: post.uri, depth: 0, parentHeight: 0 });
          assertCurrentAccount();
          if (!AppBskyFeedDefs.isThreadViewPost(targetThread) || targetThread.post.uri !== post.uri) throw new Error(quote ? `The Quoted ${terms.post} Is Unavailable.` : "The Reply Target Is Unavailable.");
          target = targetThread.post;
          const visibility = moderateSocialPost(target, actorModeration).ui("contentList");
          if (visibility.filter || visibility.blur || visibility.noOverride) throw new Error(quote ? `The Quoted ${terms.post} Is Unavailable For This Account.` : "The Reply Target Is Unavailable For This Account.");
        }
        const [previews, quotes] = await Promise.all([
          Promise.all(segments.map(segment => previewResolvers.current.get(segment.id)?.())),
          Promise.all(segments.map(segment => quoteResolvers.current.get(segment.id)?.())),
        ]);
        assertCurrentAccount();
        publication.current = newThreadPublication(actorDid, segments.map((segment, index) => ({
          ...segment,
          linkPreview: previews[index],
          replyTo: index === 0 && !quote ? target : undefined,
          quoteTo: index === 0 && quote ? target : quotes[index],
        })));
      }
      setLocked(true);
      if (thread) {
        await publishBlueskyThread({
          session: oauth, publication: publication.current, assertCurrentAccount,
          resolveActor: createThreadActorResolver(ownerDid, getOAuthSession, assertCurrentAccount),
          onProgress: setCompleted, onMediaProgress: setMediaProgress, checkpoint: draft.checkpoint,
        });
      } else {
        await createBlueskyPost({ session: oauth, ...publication.current.segments[0].draft, publication: publication.current, checkpoint: draft.checkpoint, onMediaProgress: setMediaProgress, assertCurrentAccount });
      }
      assertCurrentAccount();
      await draft.clear();
      if (active.current) finish(segments.map(segment => segment.actorDid ?? actorDid));
    } catch (failure) {
      if (!publication.current?.segments.some(item => item.attempted)) {
        publication.current = undefined;
        setLocked(false);
      }
      if (active.current) setError(composerErrorMessage(failure, thread));
    } finally {
      busy.current = false;
      if (active.current) {
        setMediaProgress(undefined);
        setPending(false);
      }
    }
  }

  function accountPicker(segment: ThreadSegment, index: number) {
    return <SocialComposeAccountPicker label={index === 0 ? (quote ? "Quote As" : "Reply As") : `${terms.post} ${index + 1} As`}
      ownerDid={ownerDid} accounts={accounts} actorDid={segment.actorDid ?? actorDid} disabled={disabled}
      onChange={did => { updateSegment(segment.id, previous => ({ ...previous, actorDid: did })); setError(undefined); }} />;
  }

  if (!draft.loaded) return <p role="status">Loading Draft…</p>;

  return <>
    {accountPicker(segments[0], 0)}
    {locked && thread ? <p role="status">{completed} of {segments.length} {terms.posts} Published</p> : null}
    {locked && !pending ? discardRequested ? <div className="rounded-xl border p-3 text-sm">
      <p>Discard This Draft? A {terms.post} With An Unconfirmed Result May Already Be Published.</p>
      <Button type="button" variant="destructive" onClick={() => { void draft.clear().then(() => {
        publication.current = undefined;
        setLocked(false);
        setSegments([{ id: "first", text: "", actorDid: initialActor ?? ownerDid }]);
        setCompleted(0);
        setError(undefined);
        setDiscardRequested(false);
      }).catch(() => setError("Draft Could Not Be Cleared")); }}>Discard Draft</Button>
      <Button type="button" variant="outline" onClick={() => setDiscardRequested(false)}>Keep Draft</Button>
    </div> : <Button type="button" variant="outline" onClick={() => setDiscardRequested(true)}>Start A New Draft</Button> : null}
    {!available ? <p role="alert">Choose a linked account to {quote ? "quote" : "reply"}.</p>
      : connection.error || catalog.isError ? <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">The Selected Account Could Not Be Loaded.</p>
        <Button variant="outline" onClick={() => { if (connection.error) connection.retry(); else void catalog.refetch(); }}>Retry</Button>
      </div>
      : needsActorTarget && personal && !oauth ? <p role="alert">{SCOPE_RECOVERY_MESSAGE}</p>
      : actorModeration?.userDid !== actorDid || (!personal && !oauth) ? <p role="status" className="text-sm text-muted-foreground">Loading Selected Account…</p>
      : <form className="flex min-w-0 flex-col gap-3" onKeyDown={handlePostComposerShortcut} onSubmit={event => { event.preventDefault(); void publish(); }}>
        {segments.map((segment, index) => {
          const Segment = index === 0 ? SocialThreadSegment : SocialThreadActorSegment;
          return <Segment key={`${segment.id}:${segment.actorDid ?? actorDid}`} accountPicker={index > 0 ? accountPicker(segment, index) : undefined} ownerDid={ownerDid} actorDid={segment.actorDid ?? actorDid} index={index} total={segments.length}
            firstLabel={quote ? "Quote Text" : "Reply Text"} firstPlaceholder={quote ? "Add a Comment…" : "Write a Reply…"} preserveFirst
            beforeEditor={index === 0 && !quote ? <SocialComposerReplyTarget post={post} moderation={moderation} /> : undefined}
            afterEditor={index === 0 && quote ? <SocialComposerQuotePreview post={post} moderation={moderation} /> : undefined}
            hasExplicitQuote={index === 0 && quote}
            moderation={actorModeration}
            suggestionActor={index === 0 && !personal && oauth ? { ownerDid, session: oauth, moderation: actorModeration, assertCurrentActor: assertCurrentAccount } : undefined}
            text={segment.text} media={segment.media} disabled={disabled} session={index === 0 ? oauth : getOAuthSession()} open
            savedPreview={segment.linkPreview} removedUrl={segment.removedLinkUrl}
            onChange={text => updateSegment(segment.id, previous => ({ ...previous, text }))}
            updateMedia={change => updateSegment(segment.id, previous => replaceSocialDraftMedia(previous, change(previous.media)))}
            onMove={direction => moveSegment(index, direction)}
            onDelete={() => setSegments(previous => previous.filter(item => item.id !== segment.id))}
            rememberRemovedUrl={removedLinkUrl => updateSegment(segment.id, previous => ({ ...previous, removedLinkUrl }))}
            registerPreview={resolve => { if (resolve) previewResolvers.current.set(segment.id, resolve); else previewResolvers.current.delete(segment.id); }}
            registerQuote={resolve => { if (resolve) quoteResolvers.current.set(segment.id, resolve); else quoteResolvers.current.delete(segment.id); }}
            onDetectedQuoteChange={quoted => setDetectedQuotes(previous => previous[segment.id] === !!quoted ? previous : { ...previous, [segment.id]: !!quoted })} />;
        })}
        <button type="button" disabled={disabled} onClick={() => setSegments(previous => [...previous, { id: crypto.randomUUID(), text: "", actorDid: previous[previous.length - 1].actorDid ?? actorDid }])} className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"><Plus aria-hidden="true" className="size-3.5" />Add {terms.post}</button>
        {!locked && <MoveToBlogPrompt contextUrl={socialPostUrl(post.uri)} hasQuote={quote} ownerDid={ownerDid} segments={segments} disabled={disabled}
          checkpoint={draft.checkpoint} clear={draft.clear} close={close}
          setMoving={value => { setMoving(value); busy.current = value; setPending(value); }}
        />}
        {draft.storageError ? <div role="alert">{draft.storageError}<Button type="button" variant="outline" onClick={() => void draft.checkpoint().catch(() => {})}>Retry Saving Draft</Button></div> : null}
        {mediaProgress ? <p role="status">{mediaProgress}</p> : null}
        {altWarning ? <div role="alert" className="rounded-xl border p-3 text-sm"><p>A {terms.post} Has An Attachment With No Alt Text. Add A Description Before Posting.</p><Button type="button" variant="outline" onClick={() => setAltWarning(false)}>Add Description</Button><Button type="button" onClick={() => void publish(true)}>Post Without Description</Button></div> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

        <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-3">
          <DialogClose disabled={pending} className="rounded-full border border-border/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">Cancel</DialogClose>
          <Button type="submit" className="rounded-full px-4" disabled={pending || !draft.loaded || !valid}>{moving ? "Moving…" : pending ? "Publishing…" : thread ? "Post Thread" : quote ? "Post Quote" : "Post Reply"}</Button>
        </div>
      </form>}
  </>;
}
