"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Plus, SquarePen, XIcon } from "lucide-react";
import type { AppBskyDraftDefs, AppBskyFeedDefs } from "@atproto/api";
import { useQueryClient } from "@tanstack/react-query";
import { useEuroskyTopicOfFeed } from "@/hooks/useEuroskyTopics";
import {
  chosenTopicDraft,
  followFirstPostHashtag,
  NEW_EUROSKY_TOPIC_DRAFT,
  withKnownTopicSpelling,
  withStartingTopic,
  type EuroskyTopicDraft,
} from "@/lib/euroskyTopics/topicDraft";
import { SocialComposerTopicField } from "./Composer/SocialComposerTopicField";
import { useSkejScheduling } from "@/hooks/useSkejScheduling";
import { scheduledInstant } from "@/components/ContentCalendar/calendarDates";
import { ScheduleTimingControls } from "./ScheduleTimingControls";
import { SchedulingReadiness } from "./SchedulingReadiness";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { getStoredOAuthDid } from "@/lib/auth";
import { SocialDraftPicker } from "./Composer/SocialDraftPicker";
import { SocialComposeAccountPicker } from "./SocialComposeAccountPicker";
import { SocialBrandComposeContent } from "./SocialBrandComposeContent";
import { SocialThreadActorSegment } from "./SocialThreadActorSegment";
import { createThreadActorResolver } from "@/lib/threadActorResolver";
import { newThreadPublication, publishBlueskyThread, validThreadText, type ThreadPublication, type ThreadSegment } from "@/lib/blueskyThreadClient";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { useSocialComposerDraft } from "@/hooks/useSocialComposerDraft";
import { removeUnavailableDraftMedia, replaceSocialDraftMedia, socialDraftHasContent } from "@/lib/socialDraftConversion";
import { missingMediaAlt, type ComposerMedia } from "@/lib/composerMedia";
import { MoveToBlogPrompt } from "./Composer/MoveToBlogPrompt";
import { useAuth } from "@/hooks/useAuth";
import { createBlueskyPost } from "@/lib/blueskyComposeClient";
import { composerErrorMessage } from "@/lib/composerErrorMessage";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { COMPOSER_DIALOG_CONTENT_CLASS, SocialComposerFolio } from "./Composer/SocialComposerFolio";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";
import { toast } from "@/lib/toast";

const COMPOSE_TOAST_ID = "social-compose";

type SocialComposeButtonProps = {
  initialDraft?: AppBskyDraftDefs.DraftView;
  initialTopic?: string;
  startedFromFeed?: string;
  defaultActorDid?: string;
  autoOpen?: boolean;
  hideTrigger?: boolean;
  onClose?: () => void;
  onDraftChanged?: () => void;
};

export function SocialComposeButton(props: SocialComposeButtonProps = {}) {
  const { session } = useAuth();
  return session ? <SocialAccountComposeButton key={`${session.did}:${props.initialDraft?.id ?? "new"}`} {...props} /> : null;
}

function SocialAccountComposeButton({ initialDraft, initialTopic, startedFromFeed, defaultActorDid, autoOpen = false, hideTrigger = false, onClose, onDraftChanged }: SocialComposeButtonProps) {
  const terms = useSocialTerminology();
  const { session, getOAuthSession } = useAuth();
  const cache = useQueryClient();
  const accounts = useBrandAccounts(session?.did ?? "");
  const [selectedActor, setSelectedActor] = useState<string | undefined>(defaultActorDid);
  const [actorMedia, setActorMedia] = useState<Record<string, ComposerMedia | undefined>>({});
  const [actorDrafts, setActorDrafts] = useState<Record<string, string>>({});
  const actorDid = selectedActor && accounts.includes(selectedActor) ? selectedActor : session?.did;
  const [open, setOpen] = useState(autoOpen);
  const [selectedDraft, setSelectedDraft] = useState<AppBskyDraftDefs.DraftView>();
  const activeDraft = selectedDraft ?? initialDraft;
  const scheduler = useSkejScheduling(session?.did ?? "", session?.did ?? "", { enabled: open && actorDid === session?.did, includeSchedules: false });
  const [mode, setMode] = useState<"now" | "schedule">("now");
  const [scheduledAt, setScheduledAt] = useState("");
  const [segments, setSegments] = useState<ThreadSegment[]>([{ id: "first", text: "" }]);
  const [topicDraft, setTopicDraft] = useState<EuroskyTopicDraft>(() =>
    initialTopic ? withStartingTopic(NEW_EUROSKY_TOPIC_DRAFT, initialTopic) : NEW_EUROSKY_TOPIC_DRAFT,
  );
  const feedTopic = useEuroskyTopicOfFeed(startedFromFeed, open && !initialTopic);
  useEffect(() => {
    if (open && feedTopic.data?.displayName) {
      setTopicDraft(previous => withStartingTopic(previous, feedTopic.data!.displayName));
    }
  }, [open, feedTopic.data?.displayName]);
  const handleKnownTopicSpelling = useCallback((displayName: string) => {
    setTopicDraft(previous => withKnownTopicSpelling(previous, displayName));
  }, []);
  const previewResolvers = useRef(new Map<string, () => Promise<ComposeLinkPreview | undefined>>());
  const quoteResolvers = useRef(new Map<string, () => Promise<AppBskyFeedDefs.PostView | undefined>>());
  const [detectedQuotes, setDetectedQuotes] = useState<Record<string, boolean>>({});
  const [removedPreviews, setRemovedPreviews] = useState<Record<string, string | undefined>>({});
  const [discardRequested, setDiscardRequested] = useState(false);
  const publication = useRef<ThreadPublication | undefined>(undefined);
  const [completed, setCompleted] = useState(0);
  const [moving, setMoving] = useState(false);
  const [locked, setLocked] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<string>();
  const [altWarning, setAltWarning] = useState(false);
  const draft = useSocialComposerDraft({
    ownerDid: session?.did ?? "",
    session: getOAuthSession(),
    enabled: open,
    initialDraft: activeDraft,
    segments,
    publicationRef: publication,
    restore: restored => {
      setSegments(restored);
      setTopicDraft(previous => followFirstPostHashtag(previous, restored[0]?.text ?? ""));
      setLocked(!!publication.current?.segments.some(item => item.attempted));
      setCompleted(publication.current?.segments.filter(item => item.result).length ?? 0);
    },
    onChanged: () => {
      void cache.invalidateQueries({ queryKey: ["socialDrafts", session?.did ?? ""] });
      onDraftChanged?.();
    },
  });
  function clearDelegatedDraft(did: string) {
    setActorDrafts(previous => ({ ...previous, [did]: "" }));
    setActorMedia(previous => ({ ...previous, [did]: undefined }));
  }
  function resetDraft() { setAltWarning(false); setRemovedPreviews({}); setDetectedQuotes({}); setLocked(false); setDiscardRequested(false); setMode("now"); setScheduledAt(""); setSegments([{ id: "first", text: "" }]); setTopicDraft(initialTopic ? withStartingTopic(NEW_EUROSKY_TOPIC_DRAFT, initialTopic) : NEW_EUROSKY_TOPIC_DRAFT); publication.current = undefined; publishedRef.current = false; setPublished(false); setCompleted(0); }
  function moveSegment(index: number, direction: -1 | 1) {
    setSegments(previous => { const next = [...previous]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; return next; });
  }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const closing = useRef(false);
  const closeAttempt = useRef(0);
  const [closingDraft, setClosingDraft] = useState(false);
  const [closeSaveFailed, setCloseSaveFailed] = useState(false);
  const publishedRef = useRef(false);
  const [published, setPublished] = useState(false);
  const currentDid = useRef(session?.did);
  useLayoutEffect(() => {
    currentDid.current = session?.did;
    return () => { currentDid.current = undefined; };
  }, [session?.did]);
  const unsupportedDraftSettings = draft.unsupportedPublishSettings;
  const threadEditor = segments.length > 1 || !!segments[0]?.actorDid;
  const delegatedSingle = !threadEditor && actorDid !== session?.did;
  const valid = segments.every(segment => !segment.actorDid || segment.actorDid === session?.did || (accounts.includes(segment.actorDid))) && !draft.completed && !published && !draft.hasUnavailableMedia && !unsupportedDraftSettings && segments.every(segment => validThreadText(segment.text, segment.media, !!detectedQuotes[segment.id]));

  async function switchDraft(next: AppBskyDraftDefs.DraftView) {
    if (busy.current || closing.current || !draft.loaded || locked || published || draft.hasConflict) throw new Error("Composer unavailable");
    closing.current = true;
    try {
      // Finish cloud synchronization and durable recovery before changing the
      // hook’s editing context and releasing its single-editor lock.
      await draft.close();
      resetDraft();
      setError(undefined);
      setCloseSaveFailed(false);
      setSelectedActor(session?.did);
      setSelectedDraft(next);
    } finally {
      closing.current = false;
    }
  }

  function announcePosted(wasScheduled: boolean, sharingNeedsAttention = false) {
    if (sharingNeedsAttention) {
      toast.info(`${terms.post} Scheduled; Calendar Sharing Needs Attention`, {
        id: COMPOSE_TOAST_ID,
        timeout: 0,
        action: { label: "Open Content Calendar to Retry Sharing", href: "/content-calendar" },
      });
    } else toast.success(wasScheduled ? `${terms.post} Scheduled` : `${terms.post} Published`, { id: COMPOSE_TOAST_ID });
  }

  async function changeOpen(value: boolean) {
    if (busy.current || closing.current) return;
    if (value) {
      closeAttempt.current++;
      setClosingDraft(false); setCloseSaveFailed(false); setError(undefined);
      setSelectedDraft(undefined);
      setTopicDraft(initialTopic ? withStartingTopic(NEW_EUROSKY_TOPIC_DRAFT, initialTopic) : NEW_EUROSKY_TOPIC_DRAFT);
      setSelectedActor(defaultActorDid && accounts.includes(defaultActorDid) ? defaultActorDid : session?.did); toast.close(COMPOSE_TOAST_ID);
      setOpen(true);
      return;
    }
    closing.current = true;
    const attempt = ++closeAttempt.current;
    setClosingDraft(true); setCloseSaveFailed(false);
    try {
      if (draft.loaded) await draft.close();
      if (attempt !== closeAttempt.current) return;
      setOpen(false);
      if (!publication.current?.segments.some(item => item.attempted)) resetDraft();
      onClose?.();
    } catch (failure) {
      if (attempt !== closeAttempt.current) return;
      setCloseSaveFailed(true);
      setError(failure instanceof Error ? failure.message : "Your Draft Could Not Be Saved. Retry Before Closing.");
    } finally {
      if (attempt === closeAttempt.current) { closing.current = false; setClosingDraft(false); }
    }
  }

  function closeWithoutSaving() {
    if (busy.current) return;
    draft.closeWithoutSaving();
    closeAttempt.current++;
    closing.current = false;
    setClosingDraft(false); setCloseSaveFailed(false); setError(undefined);
    setOpen(false);
    if (!publication.current?.segments.some(item => item.attempted)) resetDraft();
    onClose?.();
  }

  async function retryDraftSync() {
    try {
      await draft.retry();
      if (draft.completed || published) {
        setOpen(false);
        resetDraft();
        onClose?.();
      }
    } catch { /* The hook retains the recovery error and local copy. */ }
  }

  function removeUnavailableAttachments() {
    setSegments(previous => previous.map(removeUnavailableDraftMedia));
  }

  async function publish(allowMissingAlt = false) {
    if (busy.current || closing.current || publishedRef.current || !valid || !session || !draft.loaded) return;
    if (mode === "schedule" && segments.some(segment => segment.media)) { setError(`Attachments Are Not Yet Supported For Scheduled ${terms.posts}. Choose ${terms.post} Now.`); return; }
    if (!allowMissingAlt && !publication.current?.segments.some(item => item.attempted) && segments.some(segment => missingMediaAlt(segment.media))) { setAltWarning(true); return; }
    setAltWarning(false);
    const did = session.did;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
      const assertCurrentAccount = () => {
        if (currentDid.current !== did || getStoredOAuthDid() !== did || getOAuthSession() !== oauth || oauth.did !== did) throw new Error("Your account changed. Please reopen the composer.");
      };
      assertCurrentAccount();
      const snapshot = await draft.beginPublication();
      assertCurrentAccount();
      const [previews, quotes] = publication.current ? [[], []] : await Promise.all([
        Promise.all(snapshot.map(async segment => {
          if (segment.media) return undefined;
          const resolved = await previewResolvers.current.get(segment.id)?.();
          // Native drafts may attach a link independently of their text. Preserve
          // that attachment unless the user explicitly removed its preview.
          return resolved ?? (segment.removedLinkUrl !== segment.linkPreview?.uri ? segment.linkPreview : undefined);
        })),
        Promise.all(snapshot.map(segment => quoteResolvers.current.get(segment.id)?.())),
      ]);
      const linkPreview = previews[0];
      const quoteTo = quotes[0];
      assertCurrentAccount();
      const rootTopic = topicDraft.value.trim() || undefined;
      if (mode === "schedule") {
        const instant = scheduledInstant(scheduledAt);
        if (!instant || !scheduler.readiness.data?.connected) throw new Error("Scheduling Is Not Ready.");
        if (quoteTo) await scheduler.schedule(snapshot[0].text, instant, linkPreview, quoteTo);
        else await scheduler.schedule(snapshot[0].text, instant, linkPreview);
        assertCurrentAccount();
      } else if (segments.length > 1 || snapshot[0].actorDid && snapshot[0].actorDid !== did) {
        publication.current ??= newThreadPublication(did, snapshot.map((segment, index) => ({ ...segment, linkPreview: previews[index], quoteTo: quotes[index], topic: index === 0 ? rootTopic : undefined })));
        setLocked(true);
        await publishBlueskyThread({ session: oauth, publication: publication.current, resolveActor: createThreadActorResolver(did, getOAuthSession, assertCurrentAccount), assertCurrentAccount, onProgress: setCompleted, onMediaProgress: setMediaProgress, checkpoint: draft.checkpoint });
      } else {
        publication.current ??= newThreadPublication(did, [{ ...snapshot[0], linkPreview, quoteTo, topic: rootTopic }]);
        setLocked(true);
        await createBlueskyPost({ session: oauth, text: snapshot[0].text, linkPreview, quoteTo, topic: rootTopic, media: snapshot[0].media, assertCurrentAccount, publication: publication.current, checkpoint: draft.checkpoint, onMediaProgress: setMediaProgress });
      }
      if (currentDid.current !== did) return;
      publishedRef.current = true; setPublished(true);
      for (const actor of new Set(snapshot.map(segment => segment.actorDid))) {
        if (actor && actor !== did) void cache.invalidateQueries({ queryKey: ["brandAccounts", did, actor] });
      }
      await draft.complete();
      setOpen(false);
      resetDraft();
      if (currentDid.current === did) announcePosted(mode === "schedule");
      onClose?.();
      void cache.invalidateQueries({ predicate: query => query.queryKey[0] === "blueskySocial" && query.queryKey[1] === did && ["timeline", "profileTimeline"].includes(String(query.queryKey[2])) });
    } catch (failure) {
      if (publication.current && !publication.current.segments.some(segment => segment.attempted)) { publication.current = undefined; setLocked(false); }
      if (currentDid.current === did && publication.current?.segments.some(segment => segment.result)) void cache.invalidateQueries({ predicate: query => query.queryKey[0] === "blueskySocial" && query.queryKey[1] === did && ["timeline", "profileTimeline"].includes(String(query.queryKey[2])) });
      if (currentDid.current === did) setError(composerErrorMessage(failure, segments.length > 1));
    } finally {
      draft.endPublication();
      busy.current = false;
      setPending(false); setMediaProgress(undefined);
    }
  }

  if (!session) return null;
  const draftStatus = !draft.loaded ? "Restoring Draft…" : draft.saving ? "Saving Draft…" : draft.status;
  const showDraftStatus = draftStatus !== "Draft Saved Locally" && draftStatus !== "Draft Saved";
  return <div className="absolute bottom-4 right-4 z-20 flex flex-col items-end gap-2 sm:bottom-6 sm:right-6">
    <Dialog open={open} onOpenChange={value => { void changeOpen(value); }}>
      {!hideTrigger ? <DialogTrigger data-social-compose-trigger="" aria-label={`Compose ${terms.post}`} className="inline-flex size-14 items-center justify-center rounded-full border border-primary/30 bg-primary text-primary-foreground shadow-[var(--theme-halo),var(--shadow-lg)] transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"><SquarePen aria-hidden="true" className="size-6" /></DialogTrigger> : null}
      <DialogContent className={COMPOSER_DIALOG_CONTENT_CLASS} showCloseButton={false}>
        <SocialComposerFolio
          header={
            <>
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-sm font-semibold">{activeDraft ? segments.length > 1 ? "Edit Thread Draft" : `Edit ${terms.post} Draft` : segments.length > 1 ? "New Thread" : `New ${terms.post}`}</DialogTitle>
                {delegatedSingle ? <DialogDescription className="text-xs">Share a {terms.post} on Bluesky</DialogDescription> : null}
              </div>
              {!pending ? <DialogClose aria-label="Close" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground"><XIcon className="size-4" /></DialogClose> : null}
            </>
          }
        >
        {closingDraft || closeSaveFailed ? <div role="alert" className="rounded-xl border p-3 text-sm">
          <p>{closingDraft ? "The Draft Is Still Saving." : "The Draft Could Not Be Saved."} Close Without Saving? Your Latest Edits May Be Lost.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={pending} onClick={closeWithoutSaving}>Close Without Saving</Button>
            {!closingDraft ? <Button type="button" variant="outline" onClick={() => setCloseSaveFailed(false)}>Keep Editing</Button> : null}
          </div>
        </div> : null}
        {!threadEditor ? <SocialComposeAccountPicker ownerDid={session.did} accounts={accounts} actorDid={actorDid!} disabled={pending || closingDraft || locked} onChange={did => { setSelectedActor(did); setError(undefined); }} /> : null}
        {delegatedSingle ? <SocialBrandComposeContent key={`${session.did}:${actorDid}`} ownerDid={session.did} actorDid={actorDid!}
          draft={{
            media: actorMedia[actorDid!],
            updateMedia: change => setActorMedia(previous => ({ ...previous, [actorDid!]: change(previous[actorDid!]) })),
            text: actorDrafts[actorDid!] ?? "",
            setText: text => setActorDrafts(previous => ({ ...previous, [actorDid!]: text })),
          }}
          onPendingChange={value => { busy.current = value; setPending(value); }}
          close={() => { void changeOpen(false); }}
          onPublished={(wasScheduled, attention) => {
            clearDelegatedDraft(actorDid!);
            setOpen(false);
            if (currentDid.current === session.did) announcePosted(wasScheduled, attention);
          }}
          onAddPost={() => {
          const first = { id: crypto.randomUUID(), text: actorDrafts[actorDid!] ?? "", media: actorMedia[actorDid!], actorDid };
          const hasPersonalDraft = socialDraftHasContent(segments);
          setSegments(previous => hasPersonalDraft ? [...previous, first] : [first, { id: crypto.randomUUID(), text: "", actorDid }]);
          clearDelegatedDraft(actorDid!);
          setSelectedActor(session.did);
          setMode("now");
        }} addPostDisabled={!draft.loaded || draft.completed || !!unsupportedDraftSettings || pending || closingDraft || locked} addPostLabel={socialDraftHasContent(segments) ? "Add to Personal Draft as Thread" : `Add ${terms.post}`} /> : <form key={session.did} className="flex min-w-0 flex-col gap-3" onKeyDown={event => handlePostComposerShortcut(event, { onAddSegment: !(pending || closingDraft || locked || !draft.loaded || mode === "schedule") ? () => setSegments(previous => [...previous, { id: crypto.randomUUID(), text: "", actorDid: previous.at(-1)?.actorDid ?? session.did }]) : undefined })} onSubmit={event => { event.preventDefault(); void publish(); }}>
          {segments.map((segment, index) => <SocialThreadActorSegment key={segment.id} ownerDid={session.did} actorDid={segment.actorDid ?? session.did}
            beforeEditor={index === 0 && mode === "now" ? <SocialComposerTopicField topic={topicDraft} disabled={pending || closingDraft || locked || !draft.loaded} onChange={value => setTopicDraft(chosenTopicDraft(value))} onKnownSpelling={handleKnownTopicSpelling} /> : undefined}
            draftPicker={index === 0 ? <SocialDraftPicker currentId={draft.cloudId ?? activeDraft?.id} disabled={pending || closingDraft || locked || !draft.loaded || draft.completed || published || draft.hasConflict} onSelect={switchDraft} /> : null}
            accountPicker={threadEditor ? <SocialComposeAccountPicker ownerDid={session.did} accounts={accounts}
              actorDid={segment.actorDid ?? session.did} label={`${terms.post} ${index + 1} As`} disabled={pending || closingDraft || locked || !draft.loaded}
              onChange={did => { setMode("now"); setSegments(previous => previous.map(item => item.id === segment.id ? { ...item, actorDid: did } : item)); setError(undefined); }} /> : undefined} savedPreview={segment.linkPreview} text={segment.text} index={index} total={segments.length} disabled={pending || closingDraft || locked || !draft.loaded} mediaDisabled={mode === "schedule"} media={segment.media} updateMedia={change => setSegments(previous => previous.map(item => item.id === segment.id ? replaceSocialDraftMedia(item, change(item.media)) : item))} session={getOAuthSession()} open={open} onChange={value => { setSegments(previous => previous.map(item => item.id === segment.id ? { ...item, text: value } : item)); if (index === 0) setTopicDraft(previous => followFirstPostHashtag(previous, value)); }} onMove={direction => moveSegment(index, direction)} onDelete={() => setSegments(previous => previous.filter(item => item.id !== segment.id))} removedUrl={removedPreviews[segment.id] ?? segment.removedLinkUrl} rememberRemovedUrl={url => { setRemovedPreviews(previous => ({ ...previous, [segment.id]: url })); setSegments(previous => previous.map(item => item.id === segment.id ? { ...item, removedLinkUrl: url } : item)); }} registerPreview={resolve => { if (resolve) previewResolvers.current.set(segment.id, resolve); else previewResolvers.current.delete(segment.id); }} registerQuote={resolve => { if (resolve) quoteResolvers.current.set(segment.id, resolve); else quoteResolvers.current.delete(segment.id); }} onDetectedQuoteChange={post => setDetectedQuotes(previous => previous[segment.id] === !!post ? previous : { ...previous, [segment.id]: !!post })} />)}
          <div className="@container/timing flex flex-wrap items-center justify-between gap-2">
            <button type="button" disabled={pending || closingDraft || locked || !draft.loaded || mode === "schedule"} onClick={() => setSegments(previous => [...previous, { id: crypto.randomUUID(), text: "", actorDid: previous.at(-1)?.actorDid ?? session.did }])} className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs @max-[18rem]/timing:px-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"><Plus aria-hidden="true" className="size-3.5" />Add {terms.post}</button>
            {segments.length === 1 && (!segments[0].actorDid || segments[0].actorDid === session.did) ? <ScheduleTimingControls inline mode={mode} value={scheduledAt} disabled={pending || closingDraft || locked || !draft.loaded} onModeChange={setMode} onChange={setScheduledAt} /> : null}
          </div>
          {draft.loaded && !locked && !published && !draft.hasConflict && !unsupportedDraftSettings && <MoveToBlogPrompt
            ownerDid={session.did} segments={segments} disabled={pending || closingDraft || draft.completed}
            checkpoint={draft.checkpoint} clear={draft.clear}
            setMoving={value => { setMoving(value); busy.current = value; setPending(value); }}
            close={() => { setOpen(false); resetDraft(); onClose?.(); }}
          />}
          {segments.length > 1 ? <p className="text-xs text-muted-foreground">Threads Publish in Order. Each {terms.post} Replies to the Previous {terms.post}.</p> : null}
          {locked ? <p role="status" className="text-sm text-muted-foreground">{completed} of {segments.length} {terms.posts} Published</p> : null}
          {locked && !pending ? discardRequested ? <div className="rounded-xl border p-3 text-sm"><p>Discard the Remaining Draft? Published {terms.posts} Will Stay on Bluesky. A {terms.post} With an Unconfirmed Result May Also Have Published.</p><div className="mt-2 flex gap-2"><Button type="button" variant="destructive" onClick={() => { void draft.clear().then(() => { resetDraft(); setError(undefined); }).catch(() => setError("Draft Could Not Be Cleared")); }}>Discard Remaining Draft</Button><Button type="button" variant="outline" onClick={() => setDiscardRequested(false)}>Keep Draft</Button></div></div> : <Button type="button" variant="outline" onClick={() => setDiscardRequested(true)}>{segments.length > 1 ? "Start a New Thread" : `Start A New ${terms.post}`}</Button> : null}
          {(mode === "schedule") ? <SchedulingReadiness connected={scheduler.readiness.data?.connected} pending={scheduler.readiness.isPending} failed={scheduler.readiness.isError} connectUrl={scheduler.connectUrl} retry={() => { void scheduler.readiness.refetch(); }} /> : null}
          {showDraftStatus ? <p role="status" className="text-xs text-muted-foreground">{draftStatus}</p> : null}
          {draft.pendingCleanups ? <div role="status" className="text-sm text-muted-foreground">{terms.post} Published.<Button type="button" variant="outline" disabled={pending} onClick={() => { void draft.retryCleanups().catch(() => {}); }}>Retry Draft Cleanup</Button></div> : null}
          {draft.completed || published ? <Button type="button" variant="outline" disabled={pending || draft.saving} onClick={() => { void retryDraftSync(); }}>Finish Draft Cleanup</Button> : null}
          {draft.hasUnavailableMedia ? <div role="alert" className="space-y-2 rounded-xl border p-3 text-sm"><p>Some Attachments Are Unavailable. Retry Loading Private Photos, Reattach Them on the Original Device, or Remove Them Here.</p><Button type="button" variant="outline" disabled={pending || closingDraft || locked} onClick={removeUnavailableAttachments}>Remove Unavailable Attachments</Button></div> : null}
          {unsupportedDraftSettings ? <p role="alert" className="text-sm text-muted-foreground">This Draft Has Quote, Language, Content Label, or Audience Settings That This Composer Cannot Publish Yet. Continue in the Original App to Keep Those Settings.</p> : null}
          {draft.syncError ? <div role="alert" className="space-y-2 text-sm text-destructive"><p>{draft.syncError}</p><Button type="button" variant="outline" disabled={draft.saving} onClick={() => { void retryDraftSync(); }}>Retry Draft Sync</Button></div> : null}
          {draft.hasConflict ? <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={pending || draft.saving || locked} onClick={() => { void draft.forkLocal().catch(() => {}); }}>Keep Local As Separate Draft</Button><Button type="button" variant="outline" disabled={pending || draft.saving || locked} onClick={() => { void draft.openRemote().catch(() => {}); }}>Open Remote Version</Button></div> : null}
          {draft.storageError ? <div role="alert" className="text-sm text-destructive">{draft.storageError}<Button type="button" variant="outline" onClick={() => void draft.checkpoint().catch(() => {})}>Retry Saving Draft</Button></div> : null}
          {mediaProgress ? <p role="status">{mediaProgress}</p> : null}
          {altWarning ? <div role="alert" className="rounded-xl border p-3 text-sm"><p>Some Attachments Have No Alt Text. Add Descriptions Before Posting.</p><Button type="button" variant="outline" onClick={() => setAltWarning(false)}>Add Descriptions</Button><Button type="button" onClick={() => void publish(true)}>Post Without Descriptions</Button></div> : null}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

          <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-3">
            <DialogClose disabled={pending} className="rounded-full border border-border/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">Cancel</DialogClose>
            <Button type="submit" className="rounded-full px-4" disabled={pending || closingDraft || !draft.loaded || !valid || (mode === "schedule") && (!scheduledInstant(scheduledAt) || !scheduler.readiness.data?.connected || segments.some(segment => segment.media))}>{moving ? "Moving…" : pending ? (mode === "schedule") ? "Scheduling…" : segments.length > 1 ? `Publishing ${completed + 1} of ${segments.length}…` : "Publishing…" : (mode === "schedule") ? `Schedule ${terms.post}` : segments.length > 1 ? locked ? `Retry Remaining ${terms.posts}` : `${terms.post} Thread` : terms.post}</Button>
          </div>
        </form>}
        </SocialComposerFolio>
      </DialogContent>
    </Dialog>
  </div>;
}
