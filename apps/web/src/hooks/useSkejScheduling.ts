"use client";

import type { ArticlePublishInput } from "@/lib/articles/articlePublishingTypes";
import { listArticlePublications } from "@/lib/articles/articlePublishingClient";
import { prepareScheduledArticle } from "@/lib/articles/articleSchedulingPreparation";
import { ArticleSchedulingNotSubmittedError } from "@/lib/articles/articleSchedulingError";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { getStoredOAuthDid } from "@/lib/auth";
import { listBrandAccounts, onBrandAccountsChanged, restoreBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";
import { getSkejEnvironment } from "@/lib/skej/skejEnvironment";
import { assertPostSchedulingEnabled, isPostSchedulingEnabled } from "@/lib/postScheduling";
import { cancelSkejSchedule, createSkejSchedule, createSkejArticleSchedule, getSkejSchedulingReadiness, listSkejSchedules, rescheduleSkejPost, shareSkejSchedule, type SkejScheduleSummary } from "@/lib/skej/skejSchedulingClient";
import { readCalendarSharing, writeCalendarSharing, type CalendarSharingState } from "@/lib/skej/calendarSharingStorage";

export function useSkejScheduling(ownerDid: string, actorDid: string, options: { enabled?: boolean; includeSchedules?: boolean } = {}) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const accounts = useBrandAccounts(ownerDid);
  const brandsAvailable = brandAccountsEnabled();
  const client = useQueryClient();
  const linkage = useRef(0);
  const [revision, setRevision] = useState(0);
  useLayoutEffect(() => brandsAvailable ? onBrandAccountsChanged(() => { linkage.current++; setRevision(linkage.current); }) : undefined, [brandsAvailable]);
  const generation = useMemo(() => ({ ownerDid, actorDid, oauthSessionReloadSeq, revision, brandsAvailable }), [ownerDid, actorDid, oauthSessionReloadSeq, revision, brandsAvailable]);
  const current = useRef({ ownerDid, actorDid, mounted: true, generation });
  const writing = useRef(false);
  useLayoutEffect(() => {
    current.current = { ownerDid, actorDid, mounted: true, generation };
    return () => { current.current.mounted = false; };
  }, [ownerDid, actorDid, generation]);
  function assertCurrentActor() {
    assertPostSchedulingEnabled();
    const identity = current.current;
    if (linkage.current !== revision || identity.generation !== generation || !identity.mounted || identity.ownerDid !== ownerDid || identity.actorDid !== actorDid || session?.did !== ownerDid || getOAuthSession()?.did !== ownerDid || getStoredOAuthDid() !== ownerDid) throw new Error("Your Account Changed. Reopen the Content Calendar.");
    if (actorDid !== ownerDid && !brandAccountsEnabled()) throw new Error("Delegated Accounts Are Not Available.");
    if (actorDid !== ownerDid && !listBrandAccounts(ownerDid).includes(actorDid)) throw new Error("This Delegated Account Is No Longer Linked.");
  }
  async function requireActor() {
    assertCurrentActor();
    const primary = getOAuthSession()!;
    const oauth = actorDid === ownerDid ? primary : await restoreBrandAccount(ownerDid, actorDid);
    assertCurrentActor();
    if (getOAuthSession() !== primary) throw new Error("Your Account Changed. Reopen the Content Calendar.");
    if (oauth.did !== actorDid) throw new Error("The Scheduling Account Does Not Match.");
    return { session: oauth, assertCurrentActor: () => {
      assertCurrentActor();
      if (getOAuthSession() !== primary) throw new Error("Your Account Changed. Reopen the Content Calendar.");
    } };
  }
  function requireOperator() {
    assertCurrentActor();
    const oauth = getOAuthSession()!;
    return { session: oauth, assertCurrentActor: () => {
      assertCurrentActor();
      if (getOAuthSession() !== oauth) throw new Error("Your Account Changed. Reopen the Content Calendar.");
    } };
  }
  async function connectedOperator() {
    const operator = requireOperator();
    const ready = await getSkejSchedulingReadiness(operator);
    operator.assertCurrentActor();
    if (!ready.connected) throw new Error("Connect Your Personal Account to Share Delegated Schedules to Your Calendar.");
    return operator;
  }
  const key = ["skejScheduling", ownerDid, actorDid, oauthSessionReloadSeq, revision, brandsAvailable] as const;
  const enabled = isPostSchedulingEnabled() && options.enabled !== false && !!ownerDid && !!actorDid && session?.did === ownerDid && (actorDid === ownerDid || brandsAvailable && accounts.includes(actorDid));
  const readiness = useQuery({ queryKey: [...key, "readiness"], enabled, retry: false, staleTime: 30_000,
    queryFn: async ({ signal }) => getSkejSchedulingReadiness(await requireActor(), signal) });
  const operatorReadiness = useQuery({ queryKey: [...key, "operatorReadiness"], enabled: enabled && actorDid !== ownerDid, retry: false, staleTime: 30_000,
    queryFn: async ({ signal }) => getSkejSchedulingReadiness(requireOperator(), signal) });
  const sharingKey = ["skejCalendarSharing", ownerDid, actorDid, ownerDid] as const;
  const [sharingStorageAvailable, setSharingStorageAvailable] = useState(() => readCalendarSharing(ownerDid, actorDid, ownerDid).available);
  const sharing = useQuery<Record<string, CalendarSharingState>>({ queryKey: sharingKey, queryFn: () => ({}), initialData: () => readCalendarSharing(ownerDid, actorDid, ownerDid).states, enabled: false });
  function rememberSharing(item: SkejScheduleSummary, status: CalendarSharingState["status"], targetDid = ownerDid) {
    assertCurrentActor();
    const contextKey = ["skejCalendarSharing", ownerDid, item.did, targetDid] as const;
    client.setQueryData<Record<string, CalendarSharingState>>(contextKey, previous => {
      const next = { ...(previous ?? readCalendarSharing(ownerDid, item.did, targetDid).states), [item.scheduleUri]: { status } };
      setSharingStorageAvailable(writeCalendarSharing(ownerDid, item.did, targetDid, next));
      return next;
    });
  }
  const shareMutation = useMutation({ mutationFn: async ({ item, asActor = false }: { item: SkejScheduleSummary; asActor?: boolean }) => {
    assertCurrentActor();
    if (item.scheduleUri !== `at://${item.did}/at.skej.schedule/${item.rkey}` || (!asActor && (item.did !== actorDid || actorDid === ownerDid))) throw new Error("Choose a Valid Schedule to Share.");
    const targetDid = asActor ? actorDid : ownerDid;
    try {
      rememberSharing(item, "pending", targetDid);
      const operator = asActor ? await requireActor() : await connectedOperator();
      if (asActor) {
        const ready = await getSkejSchedulingReadiness(operator);
        operator.assertCurrentActor();
        if (!ready.connected) throw new Error("Connect This Account to Add Calendar Holds.");
      }
      operator.assertCurrentActor();
      const result = await shareSkejSchedule(operator, item.scheduleUri, item.calendarShareProof);
      operator.assertCurrentActor();
      rememberSharing(item, result.sharingStatus, targetDid);
      return result;
    } catch (error) {
      // Keep the schedule intact. Retrying this operation only shares its event.
      try { rememberSharing(item, "failed", targetDid); } catch { /* A retired actor must not update the current UI. */ }
      throw error;
    }
  } });
  const schedules = useQuery({ queryKey: [...key, "schedules"], enabled: enabled && options.includeSchedules !== false && readiness.data?.connected === true, retry: false, staleTime: 15_000,
    queryFn: async ({ signal }) => listSkejSchedules(await requireActor(), signal) });
  const mutation = useMutation({
    mutationFn: async (action: { kind: "create"; text: string; scheduledAt: string; linkPreview?: ComposeLinkPreview } | { kind: "article"; input: ArticlePublishInput; scheduledAt: string } | { kind: "cancel"; item: SkejScheduleSummary } | { kind: "reschedule"; item: SkejScheduleSummary; scheduledAt: string }) => {
      if (writing.current) throw new Error("A Scheduling Request Is Already in Progress.");
      writing.current = true;
      let articleSubmitted = false;
      try {
        const actor = await requireActor();
        const connected = await getSkejSchedulingReadiness(actor);
        actor.assertCurrentActor();
        if (!connected.connected) throw new Error("Connect This Account to Enable Scheduling.");
        if (actorDid !== ownerDid && (action.kind === "create" || action.kind === "article")) await connectedOperator();
        if (action.kind === "article") {
          if (!action.input.publication.uri.startsWith(`at://${actor.session.did}/site.standard.publication/`)) throw new Error("Choose a Publication Owned by This Account.");
          const publications = await listArticlePublications(actor.session);
          actor.assertCurrentActor();
          const publication = publications.find(item => item.uri === action.input.publication.uri);
          if (!publication) throw new Error("This Publication Is No Longer Available.");
          const prepared = await prepareScheduledArticle({ ...action.input, publication }, action.scheduledAt);
          actor.assertCurrentActor();
          articleSubmitted = true;
          const created = await createSkejArticleSchedule(actor, prepared.record, prepared.publishRkey, action.scheduledAt);
          if (actorDid !== ownerDid) await shareMutation.mutateAsync({ item: created }).catch(() => undefined);
          return created;
        }
        if (action.kind === "create") {
          const created = await createSkejSchedule(actor, action.text, action.scheduledAt, action.linkPreview);
          if (actorDid !== ownerDid) await shareMutation.mutateAsync({ item: created }).catch(() => undefined);
          return created;
        }
        if (action.kind === "cancel") return await cancelSkejSchedule(actor, action.item);
        return await rescheduleSkejPost(actor, action.item, action.scheduledAt);
      } catch (error) {
        if (action.kind === "article" && !articleSubmitted) throw new ArticleSchedulingNotSubmittedError(error);
        throw error;
      } finally { writing.current = false; }
    },
    onSuccess: () => { if (current.current.mounted && current.current.ownerDid === ownerDid && current.current.actorDid === actorDid) void client.invalidateQueries({ queryKey: key }); },
  });
  const connect = new URL(getSkejEnvironment().connectUrl);
  connect.searchParams.set("accountDid", actorDid);
  const operatorConnect = new URL(getSkejEnvironment().connectUrl);
  operatorConnect.searchParams.set("accountDid", ownerDid);
  return { readiness, operatorReadiness, schedules, sharing: sharing.data, sharingStorageAvailable, calendarSharingStatus: (scheduleUri: string) => client.getQueryData<Record<string, CalendarSharingState>>(sharingKey)?.[scheduleUri]?.status, shareToOperator: (item: SkejScheduleSummary) => shareMutation.mutateAsync({ item }), shareCalendarHold: (item: SkejScheduleSummary) => shareMutation.mutateAsync({ item, asActor: true }), connectUrl: connect.href, operatorConnectUrl: operatorConnect.href, pending: mutation.isPending || shareMutation.isPending,
    scheduleArticle: (input: ArticlePublishInput, scheduledAt: string) => mutation.mutateAsync({ kind: "article", input, scheduledAt }),
    schedule: (text: string, scheduledAt: string, linkPreview?: ComposeLinkPreview) => mutation.mutateAsync({ kind: "create", text, scheduledAt, linkPreview }),
    cancel: async (item: SkejScheduleSummary) => { await mutation.mutateAsync({ kind: "cancel", item }); },
    reschedule: async (item: SkejScheduleSummary, scheduledAt: string) => { await mutation.mutateAsync({ kind: "reschedule", item, scheduledAt }); },
  };
}
