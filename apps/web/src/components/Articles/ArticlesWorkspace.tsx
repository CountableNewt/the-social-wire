"use client";

/* eslint-disable @next/next/no-img-element -- Private original image blobs retain their format. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BlockEditorHandle } from "@samclemente/markdown-editor";
import { ArrowLeft, ChevronDown, PanelRight, Plus, RefreshCw, X } from "lucide-react";
import { ArticleSchedulingNotSubmittedError } from "@/lib/articles/articleSchedulingError";
import { useSkejScheduling } from "@/hooks/useSkejScheduling";
import { isSkejArticleSchedule } from "@/lib/skej/skejSchedulingClient";
import { ArticleScheduleDialog } from "./ArticleScheduleDialog";
import { ArticleScheduledList } from "./ArticleScheduledList";
import { useAuth } from "@/hooks/useAuth";
import { useKeyboardShortcutHandlers } from "@/contexts/KeyboardShortcutsContext";
import { useArticleDrafts } from "@/hooks/articles/useArticleDrafts";
import { getArticleDraft, getArticleDraftAsset, saveArticleDraftAsset } from "@/lib/articles/articleDraftStorage";
import { articleDraftRecordKey, deletePublishedArticle, findOffprintArticleWrapper, listArticlePublications, listPublishedArticles, publishArticle, uploadArticleImage, wasArticlePublicationNotSubmitted } from "@/lib/articles/articlePublishingClient";
import { articleEditCapability, canDeletePublishedArticle } from "@/lib/articles/articleEditCapability";
import { articlePublicationDisabledReason, assertArticlePublicationEditable, PCKT_EXTERNAL_EDITORS_MESSAGE } from "@/lib/articles/articlePublicationCapabilities";
import { sameArticleDraftContent } from "@/lib/articles/articleDraftPublicationGuard";
import { toast } from "@/lib/toast";
import type { ArticleDraft } from "@/lib/articles/articleDraftTypes";
import type { ArticleImageAsset, PublishedArticle } from "@/lib/articles/articlePublishingTypes";
import { publishedArticleUrl } from "@/lib/articles/publishedArticleUrl";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ArticleImageInput, articleImageDimensions } from "./ArticleImageInput";
import { ResearchWorkspace } from "@/components/Research/ResearchWorkspace";
import { PublishedArticleView } from "./PublishedArticleView";
import { PublishedArticleEditor, type PublishedArticleEdit } from "./PublishedArticleEditor";
import { ArticleLibrary, type ArticleLibraryTab } from "./ArticleLibrary";
import { ArticleDraftSaveStatus } from "./ArticleDraftSaveStatus";
import { ArticlePanelResizeHandle } from "./ArticlePanelResizeHandle";
import { articleMetadataInitiallyVisible, articleMetadataPanelClasses } from "./articleMetadataPanel";
import { ArticleBodyViews, type ArticleBodyMode } from "./ArticleBodyViews";
import { ArticleTagInput } from "./ArticleTagInput";

export function ArticlesWorkspace({ initialDraftId }: { initialDraftId?: string } = {}) {
  const { session } = useAuth();
  return session ? <ArticlesViewer key={session.did} did={session.did} initialDraftId={initialDraftId} /> : <p className="p-6">Log In to Write Articles.</p>;
}

function ArticlesViewer({ did, initialDraftId }: { did: string; initialDraftId?: string }) {
  const { getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const authRef = useRef({ getOAuthSession, oauthSessionReloadSeq });
  useLayoutEffect(() => { authRef.current = { getOAuthSession, oauthSessionReloadSeq }; }, [getOAuthSession, oauthSessionReloadSeq]);
  const draftActor = useCallback(() => {
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) throw new Error("Log In Again to Sync Private Drafts.");
    return { session: oauth, viewerDid: did, assertCurrentActor: () => {
      if (authRef.current.oauthSessionReloadSeq !== oauthSessionReloadSeq || authRef.current.getOAuthSession()?.did !== did) throw new Error("Your Account Changed. Reopen Articles.");
    } };
  }, [did, getOAuthSession, oauthSessionReloadSeq]);
  const local = useArticleDrafts(did, draftActor);
  const scheduler = useSkejScheduling(did, did);
  const [scheduling, setScheduling] = useState(false);
  const actionLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { draft } = local;
  const draftRef = useRef(draft);
  useEffect(() => { draftRef.current = draft; }, [draft]);
  const editor = useRef<BlockEditorHandle>(null);
  const cache = useQueryClient();
  const [editorOpen, setEditorOpen] = useState(false);
  const [publishedArticle, setPublishedArticle] = useState<PublishedArticle>();
  const [editingPublished, setEditingPublished] = useState(false);
  const [publishedDeletion, setPublishedDeletion] = useState<PublishedArticle>();
  const [metadataVisible, setMetadataVisible] = useState(articleMetadataInitiallyVisible);
  const [metadataWidth, setMetadataWidth] = useState(320);
  const [tab, setTab] = useState<ArticleLibraryTab>("drafts");
  const [mode, setMode] = useState<ArticleBodyMode>("editor");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [dialogFailure, setDialogFailure] = useState<string>();
  const [publishing, setPublishing] = useState(false);
  const [draftDeletion, setDraftDeletion] = useState<ArticleDraft>();
  const [assetState, setAssetState] = useState<{ scope?: { urls: Record<string, string> }; urls: Record<string, string> }>({ urls: {} });
  const [publishedUrl, setPublishedUrl] = useState<string>();
  const [requestedDraftFailure, setRequestedDraftFailure] = useState<string>();
  const openedDraftRequest = useRef<string | undefined>(undefined);
  const selectRequestedDraft = local.select;
  const openRequestedDraft = useCallback(async (id: string) => {
    const context = draftActor();
    await selectRequestedDraft(id);
    context.assertCurrentActor();
    if (!mounted.current) return;
    setPublishedUrl(undefined); setPublishedArticle(undefined); setMetadataVisible(articleMetadataInitiallyVisible()); setEditorOpen(true); setTab("drafts"); setRequestedDraftFailure(undefined);
  }, [selectRequestedDraft, draftActor]);
  useEffect(() => {
    if (!initialDraftId || openedDraftRequest.current === initialDraftId) return;
    openedDraftRequest.current = initialDraftId;
    void perform(async () => {
      try { await openRequestedDraft(initialDraftId); }
      catch (failure) { if (mounted.current) setRequestedDraftFailure(initialDraftId); throw failure; }
    });
  }, [initialDraftId, openRequestedDraft]);
  const session = () => { const value = getOAuthSession(); if (!value || value.did !== did) throw new Error("Log In Again to Continue."); return value; };
  const publications = useQuery({ queryKey: ["articles", did, "publications", oauthSessionReloadSeq], queryFn: ({ signal }) => listArticlePublications(session(), signal), retry: false });
  const history = useQuery({ queryKey: ["articles", did, "published", oauthSessionReloadSeq], queryFn: ({ signal }) => listPublishedArticles(session(), signal), enabled: tab === "published" || (editorOpen && !!draft?.publishingRecordKey) || (tab === "drafts" && local.drafts.some(item => !!item.publishingRecordKey && !item.publishedUri)), retry: false });
  const pendingArticle = draft?.publishingRecordKey ? history.data?.find(article => article.uri === `at://${did}/site.standard.document/${draft.publishingRecordKey}` && article.record.$type === "site.standard.document" && article.record.site === draft.publicationUri) : undefined;
  const pendingArticleUrl = pendingArticle ? publishedArticleUrl(pendingArticle, publications.data ?? []) : undefined;
  const publication = publications.data?.find(value => value.uri === draft?.publicationUri);
  const publishedPublication = publications.data?.find(value => value.uri === publishedArticle?.record.site);
  const publishedEditCapability = publishedArticle ? articleEditCapability(publishedArticle, publishedPublication) : "none";
  const deletionPublication = publications.data?.find(value => value.uri === publishedDeletion?.record.site);
  const publishedDeletable = !!publishedArticle && !publications.isPending && !publications.error && canDeletePublishedArticle(publishedPublication);
  const publicationDisabledReason = publication ? articlePublicationDisabledReason(publication) : undefined;
  const firstEditablePublication = publications.data?.find(value => !articlePublicationDisabledReason(value));
  const canCreateDraft = !publications.isPending && !publications.error && (!publications.data?.length || !!firstEditablePublication);
  const editingDisabled = busy || !!publicationDisabledReason || !!draft?.publishedUri || !!draft?.scheduleRecordKey || !!draft?.publishingRecordKey;
  const assets = draft?.assets ?? [];
  const draftId = draft?.id;
  const assetKey = JSON.stringify(assets.map(asset => asset.id));
  const assetScope = useMemo(() => ({ key: JSON.stringify([did, draftId, assetKey]), urls: {} as Record<string, string> }), [did, draftId, assetKey]);
  const assetUrls = assetState.scope === assetScope ? assetState.urls : {};
  const syncing = local.syncing;
  const cover = assets.find(asset => asset.id === draft?.coverAssetId);

  useKeyboardShortcutHandlers({
    saveDraft: () => {
      if (!editorOpen || editingDisabled || publicationDisabledReason) return false;
      void perform(local.persist);
      return true;
    },
  });
  const coverUrl = draft?.coverAssetId ? assetUrls[draft.coverAssetId] : undefined;
  useEffect(() => () => { Object.values(assetScope.urls).forEach(url => URL.revokeObjectURL(url)); }, [assetScope]);
  useEffect(() => {
    let cancelled = false;
    const urls = assetScope.urls;
    // Sync can restore bytes without changing asset IDs. Retry those reads when
    // sync finishes or the editor reopens, and let each image load independently.
    for (const id of JSON.parse(assetKey) as string[]) {
      if (!draftId || urls[id]) continue;
      void getArticleDraftAsset(did, draftId, id).then(blob => {
        if (!blob || cancelled) return;
        urls[id] = URL.createObjectURL(blob);
        setAssetState({ scope: assetScope, urls: { ...urls } });
      }).catch(error => {
        if (!cancelled) setFailure(error instanceof Error ? error.message : "Draft images could not be loaded.");
      });
    }
    return () => { cancelled = true; };
  }, [did, draftId, assetKey, assetScope, syncing, editorOpen]);
  const resolveImage = (url: string) => url.startsWith("article-asset://") ? assetUrls[url.slice("article-asset://".length)] : /^https:\/\//.test(url) ? url : undefined;
  function toastFailure(id: string, title: string) {
    return (description: string) => { if (mounted.current) toast.error(title, { id, description }); };
  }
  async function perform(action: () => Promise<unknown>, report: (message: string) => void = setFailure) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true); setFailure(undefined); setDialogFailure(undefined);
    try { await action(); }
    catch (error) { report(error instanceof Error ? socialErrorMessage(error) === SCOPE_RECOVERY_MESSAGE ? SCOPE_RECOVERY_MESSAGE : error.message : "This action could not be completed."); }
    finally { actionLock.current = false; setBusy(false); }
  }
  async function addImages(files: File[], insertionIndex?: number, cover = false) {
    toast.close("article-images");
    await perform(async () => {
      const active = draftRef.current;
      if (!active || !files.length) return;
      // The draft hook reports its own save failures inline.
      try { await local.persist(); } catch { return; }
      const descriptors = [];
      for (const file of cover ? files.slice(0, 1) : files) {
        const dimensions = await articleImageDimensions(file);
        const id = crypto.randomUUID();
        await saveArticleDraftAsset(did, active.id, id, file);
        descriptors.push({ id, alt: "", ...dimensions, mimeType: file.type, name: file.name });
      }
      if (draftRef.current?.id !== active.id) return;
      local.update({ assets: [...draftRef.current.assets ?? [], ...descriptors], ...(cover ? { coverAssetId: descriptors[0]?.id } : {}) });
      if (!cover) {
        const markdown = descriptors.map(asset => `![](${"article-asset://" + asset.id})`).join("\n\n");
        if (mode === "editor") editor.current?.insertBlock(markdown, insertionIndex);
        else local.update({ markdown: `${draftRef.current.markdown}\n\n${markdown}`.trim() });
      }
      await local.persist().catch(() => {});
    }, toastFailure("article-images", "Could Not Add Images"));
  }
  async function claimPrivateDraft(active: ArticleDraft, kind: "publish" | "schedule", recordKey: string) {
    const claimId = crypto.randomUUID();
    local.update({ publicationClaimId: claimId, ...(kind === "publish" ? { publishingRecordKey: recordKey } : { scheduleRecordKey: recordKey, scheduleUri: undefined }) });
    try {
      await local.persist({ requireRemote: true });
      const claimed = await getArticleDraft(did, active.id);
      if (!claimed || !sameArticleDraftContent(claimed, active) || claimed.publicationClaimId !== claimId || claimed.publishedUri || (kind === "publish" ? claimed.publishingRecordKey !== recordKey || !!claimed.scheduleRecordKey : claimed.scheduleRecordKey !== recordKey || !!claimed.publishingRecordKey)) throw new Error("Another Device Is Publishing or Scheduling This Draft. Refresh Articles.");
    } catch (failure) {
      await releaseUnsubmittedClaim(active, claimId, kind);
      throw failure;
    }
    return claimId;
  }
  async function releaseUnsubmittedClaim(active: ArticleDraft, claimId: string, kind: "publish" | "schedule") {
    const cached = await getArticleDraft(did, active.id);
    if (mounted.current && getOAuthSession()?.did === did && draftRef.current?.id === active.id && cached?.publicationClaimId === claimId && !cached.publishedUri && !cached.scheduleUri) {
      local.update({ publicationClaimId: undefined, ...(kind === "publish" ? { publishingRecordKey: undefined } : { scheduleRecordKey: undefined, scheduleUri: undefined }) });
      await local.persist();
    }
  }
  async function checkPendingResult(kind: "publish" | "schedule") {
    const active = draftRef.current, actor = draftActor();
    if (!active || (kind === "publish" ? !active.publishingRecordKey : !active.scheduleRecordKey)) return;
    const expectedUri = `at://${did}/site.standard.document/${active.publishingRecordKey}`;
    const published = kind === "publish" ? await history.refetch() : undefined;
    const schedules = kind === "schedule" ? await scheduler.schedules.refetch() : undefined;
    actor.assertCurrentActor();
    const cached = await getArticleDraft(did, active.id);
    actor.assertCurrentActor();
    if (!mounted.current || draftRef.current?.id !== active.id || cached?.publicationClaimId !== active.publicationClaimId || cached?.publishingRecordKey !== active.publishingRecordKey || cached?.scheduleRecordKey !== active.scheduleRecordKey) throw new Error("This Draft Changed. Sync Drafts Before Checking Again.");
    if (kind === "publish") {
      const found = !published?.error && published?.data?.find(article => article.uri === expectedUri && article.record.$type === "site.standard.document" && article.record.site === active.publicationUri);
      if (!found) throw new Error("Publication Is Still Unconfirmed. The Draft Remains Protected. Try Checking Again Later.");
      local.update({ publishedUri: found.uri, publishingRecordKey: undefined });
      setPublishedUrl(publishedArticleUrl(found, publications.data ?? []));
    } else {
      const matches = schedules?.data?.filter(isSkejArticleSchedule).filter(item => item.did === did && item.record.publishRkey === active.scheduleRecordKey && item.record.shadowRecord.site === active.publicationUri);
      if (schedules?.error || matches?.length !== 1) throw new Error("The Schedule Is Still Unconfirmed. The Draft Remains Protected. Try Checking Again Later.");
      local.update({ scheduleUri: matches[0].scheduleUri });
    }
    // The draft hook reports its own save and sync failures inline.
    await local.persist({ requireRemote: true }).catch(() => {});
  }
  async function checkPending(kind: "publish" | "schedule") {
    toast.close("article-check");
    await perform(() => checkPendingResult(kind), toastFailure("article-check", kind === "publish" ? "Could Not Confirm Publication" : "Could Not Confirm Schedule"));
  }
  async function publish() {
    await perform(async () => {
      const active = draftRef.current;
      if (!active || !publication || active.publishedUri || active.scheduleRecordKey || active.publishingRecordKey) return;
      assertArticlePublicationEditable(publication);
      await local.persist({ requireRemote: true });
      const stored = await getArticleDraft(did, active.id);
      if (!stored || stored.scheduleRecordKey || stored.publishedUri || stored.publishingRecordKey || stored.updatedAt !== active.updatedAt || !sameArticleDraftContent(stored, active)) throw new Error("This Draft Changed on Another Device. Review It Before Publishing.");
      const recordKey = await articleDraftRecordKey(active.id, active.createdAt);
      const claimId = await claimPrivateDraft(active, "publish", recordKey);
      let publicationStarted = false;
      try {
        const images: ArticleImageAsset[] = [];
        for (const asset of active.assets ?? []) {
          if (asset.id !== active.coverAssetId && !active.markdown.includes(`article-asset://${asset.id}`)) continue;
          const file = await getArticleDraftAsset(did, active.id, asset.id);
          if (!file) throw new Error(`The private image “${asset.name}” is missing. Restore it before publishing.`);
          images.push({ ...await uploadArticleImage(session(), file, asset), id: asset.id });
        }
        const publishingSession = session();
        publicationStarted = true;
        const result = await publishArticle(publishingSession, { recordKey, publication, title: active.title, description: active.excerpt, path: active.path, tags: active.tags, markdown: active.markdown, bodyAssets: images.filter(image => image.id !== active.coverAssetId), cover: images.find(image => image.id === active.coverAssetId) });
        local.update({ publishedUri: result.uri, publishingRecordKey: undefined });
        await local.persist({ requireRemote: true });
        setPublishedUrl(result.url); setPublishing(false);
        await cache.invalidateQueries({ queryKey: ["articles", did, "published"] });
      } catch (failure) {
        if (!publicationStarted || wasArticlePublicationNotSubmitted(failure)) await releaseUnsubmittedClaim(active, claimId, "publish");
        throw failure;
      }
    }, setDialogFailure);
  }
  async function schedule(instant: string) {
    if (actionLock.current) throw new Error("Another Article Action Is in Progress.");
    actionLock.current = true; setBusy(true);
    try {
      const active = draftRef.current;
      if (!active || !publication || active.publishedUri || active.scheduleRecordKey || active.publishingRecordKey) throw new Error("This Draft Cannot Be Scheduled Again. Review Its Schedule First.");
      assertArticlePublicationEditable(publication);
      if (!scheduler.readiness.data?.connected) throw new Error("Connect Skej Before Scheduling.");
      if (active.coverAssetId || (active.assets ?? []).some(asset => active.markdown.includes(`article-asset://${asset.id}`)) || /!\[.*?\]\(/.test(active.markdown) || publication.host === "offprint") throw new Error("Scheduling Supports Text Articles in Leaflet, Markpub, and Generic Publications. Remove Images Before Scheduling.");
      const snapshot = structuredClone(active);
      await local.persist({ requireRemote: true });
      const stored = await getArticleDraft(did, snapshot.id);
      if (!stored || stored.scheduleRecordKey || stored.publishedUri || stored.publishingRecordKey || stored.updatedAt !== snapshot.updatedAt || !sameArticleDraftContent(stored, snapshot)) throw new Error("This Draft Changed on Another Device. Review It Before Scheduling.");
      const recordKey = await articleDraftRecordKey(snapshot.id, snapshot.createdAt);
      session();
      if (!mounted.current || draftRef.current?.id !== snapshot.id) throw new Error("Your Account or Draft Changed.");
      // Persist intent first. An ambiguous remote result must never enable a second publish.
      await claimPrivateDraft(snapshot, "schedule", recordKey);
      session();
      if (!mounted.current) throw new Error("Your Account Changed.");
      try {
        const scheduled = await scheduler.scheduleArticle({ recordKey, publication, title: snapshot.title, description: snapshot.excerpt, path: snapshot.path, tags: snapshot.tags, markdown: snapshot.markdown }, instant);
        if (mounted.current && getOAuthSession()?.did === did && draftRef.current?.id === snapshot.id) {
          local.update({ scheduleUri: scheduled.scheduleUri }); await local.persist({ requireRemote: true });
        }
      } catch (failure) {
        if (failure instanceof ArticleSchedulingNotSubmittedError && mounted.current && getOAuthSession()?.did === did && draftRef.current?.id === snapshot.id) {
          local.update({ scheduleRecordKey: undefined, scheduleUri: undefined, publicationClaimId: undefined }); await local.persist();
        }
        throw failure;
      }
      if (mounted.current) { setTab("scheduled"); setEditorOpen(false); }
    } finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function savePublished(edit: PublishedArticleEdit) {
    await perform(async () => {
      const article = publishedArticle;
      if (!article || !publishedPublication || publishedEditCapability === "none") return;
      const active = session();
      const wrapper = publishedPublication.host === "offprint" ? await findOffprintArticleWrapper(active, article.uri) : undefined;
      const result = await publishArticle(active, { publication: publishedPublication, title: edit.title, description: edit.description, path: edit.path, tags: edit.tags, markdown: edit.markdown ?? "", preserveBody: edit.markdown === undefined, existing: { ...article, wrapperUri: wrapper?.uri, wrapperCid: wrapper?.cid } });
      const refreshed = await history.refetch();
      if (!mounted.current) return;
      setPublishedArticle(refreshed.data?.find(item => item.uri === result.uri) ?? article);
      setEditingPublished(false);
    });
  }
  async function deletePublished() {
    await perform(async () => {
      const article = publishedDeletion;
      if (!article) return;
      await deletePublishedArticle(session(), article);
      if (!mounted.current) return;
      setPublishedDeletion(undefined);
      if (publishedArticle?.uri === article.uri) { setEditingPublished(false); setPublishedArticle(undefined); }
      await cache.invalidateQueries({ queryKey: ["articles", did, "published"] });
    }, setDialogFailure);
  }
  async function deleteDraft() {
    await perform(async () => {
      const target = draftDeletion;
      if (!target || target.scheduleRecordKey || target.publishingRecordKey) return;
      await local.remove(target.id);
      if (!mounted.current) return;
      setDraftDeletion(undefined);
      if (draftRef.current?.id === target.id || draft?.id === target.id) setEditorOpen(false);
    }, setDialogFailure);
  }
  const matchingSchedules = scheduler.schedules.data?.filter(item => isSkejArticleSchedule(item) && item.record.publishRkey === draft?.scheduleRecordKey);
  const confirmedCanceled = !!draft?.scheduleUri && !scheduler.schedules.isError
    && matchingSchedules?.some(item => item.scheduleUri === draft.scheduleUri && item.status === "canceled" && item.record.status === "canceled")
    && matchingSchedules.every(item => item.status === "canceled" && item.record.status === "canceled");
  const error = failure ?? local.error ?? (publications.error ? socialErrorMessage(publications.error) : undefined);
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <FeedHeader title="Articles" subtitle={editorOpen ? "Write and Publish" : "Your Articles"} desktopSidebarToggle className="[&_[data-slot=feed-header-actions]]:w-auto [&_[data-slot=feed-header-actions]]:flex-nowrap [&_[data-slot=feed-header-actions]]:gap-1 flex-nowrap">
      {editorOpen || publishedArticle ? <Button variant="ghost" size="sm" aria-label="Back to Articles" title="Back to Articles" disabled={busy} onClick={() => { void perform(async () => { await local.persist(); setEditorOpen(false); setPublishedArticle(undefined); setEditingPublished(false); }); }}><ArrowLeft className="size-4" /><span className="hidden xl:inline">Back to Articles</span></Button> : null}
      {editorOpen || (publishedArticle && !editingPublished) ? <Button variant="ghost" size="sm" aria-label={metadataVisible ? "Hide Metadata" : "Show Metadata"} aria-expanded={metadataVisible} aria-controls="article-metadata" title={metadataVisible ? "Hide Metadata" : "Show Metadata"} onClick={() => setMetadataVisible(value => !value)}><PanelRight className="size-4" /><span className="hidden xl:inline">Metadata</span></Button> : null}
      <Button variant="ghost" size="sm" aria-label="Sync Drafts" title="Sync Drafts" disabled={busy || local.syncing} onClick={() => { void local.refresh(); }}><RefreshCw className={`size-4 ${local.syncing ? "animate-spin" : ""}`} /><span className="hidden xl:inline">Sync Drafts</span></Button>
      <Button size="sm" aria-label="New Article" title="New Article" disabled={busy || local.loading || !canCreateDraft} onClick={() => { if (!canCreateDraft) return; void perform(async () => { await local.create(firstEditablePublication?.uri); setEditorOpen(true); setMetadataVisible(articleMetadataInitiallyVisible()); setPublishedArticle(undefined); setTab("drafts"); setPublishedUrl(undefined); }); }}><Plus className="size-4" /><span className="hidden xl:inline">New Article</span></Button>
    </FeedHeader>
    {(editorOpen && publication && publicationDisabledReason) || (publishedArticle && publishedPublication && articlePublicationDisabledReason(publishedPublication)) ? <p className="border-b px-4 py-3 text-sm text-muted-foreground">{PCKT_EXTERNAL_EDITORS_MESSAGE} Its Blogs Are Disabled.</p> : null}
    {error ? <div role="alert" className="border-b p-3 text-sm text-destructive">{error}<Button variant="outline" size="sm" className="ml-2" onClick={() => { void perform(async () => { if (requestedDraftFailure) await openRequestedDraft(requestedDraftFailure); else { await local.persist(); await publications.refetch(); } }); }}>Retry</Button></div> : null}
    {!editorOpen && !publishedArticle ? <ArticleLibrary did={did} publications={publications.data ?? []} publicationsReady={!publications.isPending && !publications.error} tab={tab} onTabChange={setTab} drafts={local.drafts} loading={local.loading || (local.syncing && !local.drafts.length)} busy={busy}
      onDeleteDraft={target => { setDialogFailure(undefined); setDraftDeletion(target); }}
      onOpenDraft={id => { void perform(async () => { await local.select(id); setPublishedUrl(undefined); setPublishedArticle(undefined); setMetadataVisible(articleMetadataInitiallyVisible()); setEditorOpen(true); }); }}
      published={history.data ?? []} publishedPending={history.isPending} publishedFetching={history.isFetching} publishedError={history.error} onRetryPublished={() => { void history.refetch(); }} onOpenPublished={article => { setPublishedArticle(article); setEditingPublished(false); setMetadataVisible(articleMetadataInitiallyVisible()); }}
      onEditPublished={article => { setFailure(undefined); setPublishedArticle(article); setEditingPublished(true); }}
      onDeletePublished={article => { setDialogFailure(undefined); setPublishedDeletion(article); }}
      research={<ResearchWorkspace did={did} />} scheduled={<ArticleScheduledList did={did} publications={publications.data ?? []} scheduler={scheduler} onCanceled={async item => {
        if (isSkejArticleSchedule(item) && draftRef.current?.scheduleRecordKey === item.record.publishRkey && draftRef.current?.scheduleUri === item.scheduleUri) { local.update({ scheduleRecordKey: undefined, scheduleUri: undefined, publicationClaimId: undefined }); await local.persist(); }
      }} />} /> : publishedArticle && editingPublished && publishedEditCapability !== "none" ? <PublishedArticleEditor key={publishedArticle.cid} article={publishedArticle} capability={publishedEditCapability} busy={busy} onCancel={() => setEditingPublished(false)} onSave={edit => { void savePublished(edit); }} />
      : publishedArticle ? <PublishedArticleView article={publishedArticle} publications={publications.data ?? []} metadataVisible={metadataVisible} onMetadataClose={() => setMetadataVisible(false)} metadataWidth={metadataWidth} onMetadataWidthChange={setMetadataWidth} busy={busy} onEdit={publishedEditCapability === "none" ? undefined : () => { setFailure(undefined); setEditingPublished(true); }} onDelete={publishedDeletable ? () => { setDialogFailure(undefined); setPublishedDeletion(publishedArticle); } : undefined} /> : <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {!draft ? <div className="flex min-h-60 flex-1 items-center justify-center p-6 text-muted-foreground">Select a Draft or Create an Article.</div> : <div className="flex min-h-0 min-w-0 flex-1">
        <section aria-label="Article Editor" aria-busy={busy} className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center gap-2"><ArticleDraftSaveStatus status={local.status} syncing={local.syncing} /><Button variant="outline" size="sm" disabled={editingDisabled} onClick={() => { if (!publicationDisabledReason) void perform(local.persist); }}>Save Draft</Button><Button size="sm" variant="outline" disabled={busy || !scheduler.readiness.data?.connected || !publication || !!publicationDisabledReason || !draft.title.trim() || !draft.markdown.trim() || !!draft.publishedUri || !!draft.scheduleRecordKey || !!draft.publishingRecordKey} onClick={() => setScheduling(true)}>Schedule Article</Button><Button size="sm" disabled={busy || !publication || !!publicationDisabledReason || !draft.title.trim() || !draft.markdown.trim() || !!draft.publishedUri || !!draft.scheduleRecordKey || !!draft.publishingRecordKey} onClick={() => { setDialogFailure(undefined); setPublishing(true); }}>Publish Article</Button></div>
          {!scheduler.readiness.data?.connected ? <p className="mb-3 text-xs text-muted-foreground">Open Scheduled to Connect Skej.</p> : null}
          {draft.publishingRecordKey ? <p role="status" className="mb-4 rounded-lg bg-muted p-3 text-sm">Publication May Have Completed. Check Published Articles Before Taking Further Action.</p> : null}
          {draft.publishingRecordKey ? <div className="mb-4">{pendingArticleUrl ? <a href={pendingArticleUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", className: "h-auto px-4 py-2" })} onClick={() => { void checkPending("publish"); }}>Open Article</a> : <Button variant="outline" disabled={busy} className="h-auto px-4 py-2" onClick={() => { void checkPending("publish"); }}>Check Publication</Button>}</div> : null}
          {draft.scheduleRecordKey && !draft.scheduleUri ? <Button variant="outline" size="sm" disabled={busy} onClick={() => { void checkPending("schedule"); }}>Check Schedule</Button> : null}
          {draft.scheduleRecordKey ? <p role="status" className="mb-4 rounded-lg bg-muted p-3 text-sm">Scheduling Was Requested. This Draft Is Locked to Prevent Duplicate Publication. Review or Cancel Its Schedule in Scheduled. If the Request Failed, Refresh Schedules Before Taking Further Action.</p> : null}
          {draft.scheduleRecordKey && confirmedCanceled ? <Button variant="outline" size="sm" disabled={busy} onClick={() => { void perform(async () => { local.update({ scheduleRecordKey: undefined, scheduleUri: undefined, publicationClaimId: undefined }); await local.persist(); }); }}>Unlock Canceled Draft</Button> : null}
          {draft.publishedUri ? <p className="mb-4 rounded-lg bg-muted p-3 text-sm">Published to Your PDS. {publishedUrl ? <a href={publishedUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open Article</a> : null} Edit It From Published Articles.</p> : null}
          {coverUrl ? <img src={coverUrl} alt={cover?.alt || "Article Cover"} className="mb-5 max-h-72 w-full rounded-xl object-contain" /> : null}
          {mode === "viewer" ? <header className="mb-5 space-y-2"><h1 className="break-words text-3xl font-semibold leading-tight">{draft.title || "Untitled Article"}</h1>{draft.excerpt ? <p className="whitespace-pre-wrap text-muted-foreground">{draft.excerpt}</p> : null}</header> : <label className="mb-5 block"><span className="mb-2 block text-sm font-medium">Title</span><Input aria-label="Article Title" placeholder="Untitled Article" value={draft.title} disabled={editingDisabled} onChange={event => local.update({ title: event.target.value })} className="h-auto py-2 text-xl font-semibold" /></label>}
          <ArticleBodyViews draftId={draft.id} markdown={draft.markdown} mode={mode} onModeChange={setMode} onChange={markdown => local.update({ markdown })} editorRef={editor} resolveImageURL={resolveImage} onImageFiles={(files, index) => addImages(files, index)} readOnly={editingDisabled} busy={busy} controls={<ArticleImageInput label="Add Images" multiple disabled={editingDisabled} onFiles={files => addImages(files)} />} />
        </section>
        <aside id="article-metadata" aria-label="Article Details" hidden={!metadataVisible} style={{ "--article-metadata-width": `${metadataWidth}px` } as React.CSSProperties} className={`${articleMetadataPanelClasses} ${metadataVisible ? "" : "hidden"}`} onKeyDown={event => { if (event.key === "Escape" && !window.matchMedia?.("(min-width: 64rem)").matches) setMetadataVisible(false); }}>
          <ArticlePanelResizeHandle width={metadataWidth} onWidthChange={setMetadataWidth} />
          <div className="h-full min-h-0 space-y-4 overflow-y-auto">
          <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Article Details</h2><Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Close Metadata" onClick={() => setMetadataVisible(false)}><X className="size-4" /></Button></div>
          <label className="block space-y-1 text-sm"><span>Publication</span><div className="relative"><select aria-label="Article Publication" value={draft.publicationUri} disabled={busy || !!draft.publishedUri || !!draft.scheduleRecordKey || !!draft.publishingRecordKey} onChange={event => { const selected = publications.data?.find(value => value.uri === event.target.value); if (!event.target.value || (selected && !articlePublicationDisabledReason(selected))) local.update({ publicationUri: event.target.value }); }} className="w-full appearance-none rounded-md border bg-background py-2 pl-3 pr-9"><option value="">Select a Publication</option>{publications.data?.map(pub => <option key={pub.uri} value={pub.uri} disabled={!!articlePublicationDisabledReason(pub)}>{pub.name}{articlePublicationDisabledReason(pub) ? ` — ${PCKT_EXTERNAL_EDITORS_MESSAGE}` : ""}</option>)}</select><ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" aria-hidden="true" /></div></label>
          {publications.isPending ? <p role="status" className="text-xs">Loading Publications…</p> : !publications.error && !publications.data?.length ? <p className="text-xs text-muted-foreground">Create a publication in your publishing app, then refresh here.</p> : null}
          <Button size="sm" variant="outline" disabled={busy || publications.isFetching} onClick={() => { void publications.refetch(); }}>Refresh Publications</Button>
          {publication?.host === "unknown" && !publicationDisabledReason ? <p className="text-xs text-muted-foreground">This publication uses a generic format. Its website may not support all formatting.</p> : null}
          <label className="block space-y-1 text-sm"><span>Excerpt</span><textarea aria-label="Article Excerpt" value={draft.excerpt} disabled={editingDisabled} onChange={event => local.update({ excerpt: event.target.value })} rows={3} className="w-full rounded-md border bg-background p-2 text-sm" /></label>
          <label className="block space-y-1 text-sm"><span>Path</span><Input aria-label="Article Path" placeholder="/my-article" value={draft.path} disabled={editingDisabled} onChange={event => local.update({ path: event.target.value })} /></label>
          <ArticleTagInput key={draft.id} tags={draft.tags} disabled={editingDisabled} onChange={tags => local.update({ tags })} />
          {coverUrl ? <img src={coverUrl} alt={cover?.alt || "Article Cover"} className="aspect-video w-full rounded-lg object-contain" /> : null}
          <ArticleImageInput label="Choose Cover Image" disabled={editingDisabled} onFiles={files => addImages(files, undefined, true)} />
          {draft.coverAssetId ? <Button variant="ghost" size="sm" disabled={editingDisabled} onClick={() => local.update({ coverAssetId: undefined })}>Remove Cover</Button> : null}
          <Button variant="destructive" size="sm" disabled={busy || !!draft.scheduleRecordKey || !!draft.publishingRecordKey} onClick={() => { setDialogFailure(undefined); setDraftDeletion(draft); }}>Delete Private Draft</Button>
          </div>
        </aside>
      </div>}
    </div>}
    {scheduling && draft ? <ArticleScheduleDialog title={draft.title} save={schedule} close={() => setScheduling(false)} /> : null}
    <Dialog open={publishing} onOpenChange={open => { if (!busy) setPublishing(open); }}><DialogContent><DialogTitle>Publish Article?</DialogTitle><DialogDescription>This publishes “{draft?.title}” to {publication?.name} on your public PDS.</DialogDescription>{dialogFailure ? <p role="alert" className="text-sm text-destructive">{dialogFailure}</p> : null}<div className="flex gap-2"><Button disabled={busy} onClick={() => { void publish(); }}>{busy ? "Publishing…" : "Publish Now"}</Button><DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose></div></DialogContent></Dialog>
    <Dialog open={!!publishedDeletion} onOpenChange={open => { if (!busy && !open) setPublishedDeletion(undefined); }}><DialogContent><DialogTitle>Delete Published Article?</DialogTitle><DialogDescription>This permanently deletes “{String(publishedDeletion?.record.title ?? "Untitled Article")}” from your PDS{deletionPublication ? ` and removes it from ${deletionPublication.name}` : ""}. This can’t be undone.</DialogDescription>{dialogFailure ? <p role="alert" className="text-sm text-destructive">{dialogFailure}</p> : null}<div className="flex gap-2"><Button variant="destructive" disabled={busy} onClick={() => { void deletePublished(); }}>{busy ? "Deleting…" : "Delete Article"}</Button><DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose></div></DialogContent></Dialog>
    <Dialog open={!!draftDeletion} onOpenChange={open => { if (!busy && !open) setDraftDeletion(undefined); }}><DialogContent><DialogTitle>Delete Private Draft?</DialogTitle><DialogDescription>This deletes “{draftDeletion?.title || "Untitled Article"}” and its synced images across your devices. Published articles remain available.</DialogDescription>{dialogFailure ? <p role="alert" className="text-sm text-destructive">{dialogFailure}</p> : null}<div className="flex gap-2"><Button variant="destructive" disabled={busy} onClick={() => { void deleteDraft(); }}>{busy ? "Deleting…" : "Delete Draft"}</Button><DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose></div></DialogContent></Dialog>
  </div>;
}
