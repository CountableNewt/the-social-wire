"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComposerMedia } from "@/lib/composerMedia";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { assertPostSchedulingEnabled, isPostSchedulingEnabled } from "@/lib/postScheduling";
import { useSkejScheduling } from "@/hooks/useSkejScheduling";
import { scheduledInstant } from "@/components/ContentCalendar/calendarDates";
import { ScheduleTimingControls } from "./ScheduleTimingControls";
import { SchedulingReadiness } from "./SchedulingReadiness";
import { OperatorSchedulingReadiness } from "./OperatorSchedulingReadiness";
import { useBrandAccountSession } from "@/hooks/useBrandAccounts";
import { createAuthenticatedAppViewAgent, getBlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { publishBrandPost } from "@/lib/brandAccounts/brandAccountSocialClient";
import { BrandPostComposer, type BrandComposerDraft } from "@/components/BrandAccounts/BrandPostComposer";
import { Button } from "@/components/ui/button";

type BrandComposeProps = { onAddPost?: () => void; addPostLabel?: string; addPostDisabled?: boolean; draft: BrandComposerDraft; ownerDid: string; actorDid: string; onPendingChange: (pending: boolean) => void; onPublished: (scheduled: boolean, sharingNeedsAttention?: boolean) => void; close: () => void };

export function SocialBrandComposeContent(props: BrandComposeProps) {
  return brandAccountsEnabled() ? <EnabledBrandComposeContent {...props} /> : null;
}

function EnabledBrandComposeContent({ draft, ownerDid, actorDid, onPendingChange, onPublished, close, onAddPost, addPostDisabled, addPostLabel }: BrandComposeProps) {
  const terms = useSocialTerminology();
  const connection = useBrandAccountSession(ownerDid, actorDid);
  const cache = useQueryClient();
  const scheduler = useSkejScheduling(ownerDid, actorDid, { includeSchedules: false });
  const [mode, setMode] = useState<"now" | "schedule">("now");
  const [scheduledAt, setScheduledAt] = useState("");
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const key = ["brandAccounts", ownerDid, actorDid, connection.generation] as const;
  const catalog = useQuery({ queryKey: [...key, "catalog"], enabled: !!connection.session, queryFn: async ({ signal }) => { connection.assertCurrentActor(); const data = await getBlueskySocialCatalog(connection.session!, signal, { includeFeeds: false }); connection.assertCurrentActor(); return data; }, retry: false });
  const moderation = !catalog.isError && catalog.data?.moderation.userDid === actorDid ? catalog.data.moderation : undefined;
  const profile = useQuery({ queryKey: [...key, "profile"], enabled: !!connection.session && !!moderation, queryFn: async ({ signal }) => { connection.assertCurrentActor(); const { data } = await createAuthenticatedAppViewAgent(connection.session!).app.bsky.actor.getProfile({ actor: actorDid }, { signal }); connection.assertCurrentActor(); if (data.did !== actorDid) throw new Error("Account Identity Does Not Match."); return data; }, retry: false });
  async function publish(text: string, linkPreview?: ComposeLinkPreview, media?: ComposerMedia) {
    if (locked.current) throw new Error(`Wait For the Current ${terms.post}.`);
    if (mode === "schedule") assertPostSchedulingEnabled();
    connection.assertCurrentActor();
    locked.current = true; setPending(true); onPendingChange(true);
    try {
      let sharingNeedsAttention = false;
      if (mode === "schedule") {
        if (media) throw new Error("Remove Photos Before Scheduling.");
        const instant = scheduledInstant(scheduledAt);
        if (!instant || !scheduler.readiness.data?.connected || !scheduler.operatorReadiness?.data?.connected) throw new Error("Scheduling Is Not Ready.");
        const created = await scheduler.schedule(text, instant, linkPreview);
        // Sharing has its own retry path. A successful schedule must never return
        // to this composer's create action because its calendar mirror failed.
        sharingNeedsAttention = scheduler.calendarSharingStatus?.(created.scheduleUri) !== "shared";
      } else {
        await publishBrandPost({ session: connection.session!, text, linkPreview, media, assertCurrentActor: connection.assertCurrentActor });
        connection.assertCurrentActor();
      }
      void cache.invalidateQueries({ queryKey: ["brandAccounts", ownerDid, actorDid] });
      onPublished(mode === "schedule", sharingNeedsAttention);
    }
    finally { locked.current = false; setPending(false); onPendingChange(false); }
  }
  if (connection.error || catalog.isError || profile.isError) return <div className="space-y-2"><p role="alert" className="text-sm text-destructive">The Selected Delegated Account Could Not Be Loaded.</p><Button variant="outline" onClick={() => { connection.retry(); }}>Retry</Button></div>;
  if (!connection.session || !moderation || !profile.data) return <p role="status" className="text-sm text-muted-foreground">Loading Selected Account…</p>;
  return <><BrandPostComposer draft={draft} scheduling={isPostSchedulingEnabled() ? { scheduled: mode === "schedule", controls: <><ScheduleTimingControls mode={mode} value={scheduledAt} disabled={pending || !!draft.media} onModeChange={setMode} onChange={setScheduledAt} />{mode === "schedule" ? <><OperatorSchedulingReadiness scheduler={scheduler} /><SchedulingReadiness connected={scheduler.readiness.data?.connected} pending={scheduler.readiness.isPending} failed={scheduler.readiness.isError} connectUrl={scheduler.connectUrl} retry={() => { void scheduler.readiness.refetch(); }} /></> : null}</>, submitLabel: mode === "schedule" ? `Schedule ${terms.post}` : "Post", pendingLabel: mode === "schedule" ? "Scheduling…" : "Publishing…", valid: mode === "now" || !!scheduledInstant(scheduledAt) && !!scheduler.readiness.data?.connected && !!scheduler.operatorReadiness?.data?.connected } : undefined} inline ownerDid={ownerDid} session={connection.session} moderation={moderation} profile={profile.data} pending={pending} publish={publish} close={close} assertCurrentActor={connection.assertCurrentActor} />
    {mode === "now" && onAddPost ? <button type="button" disabled={pending || addPostDisabled || draft.media?.kind === "photos" && draft.media.photos.some(photo => photo.status === "preparing")} onClick={onAddPost} className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"><Plus aria-hidden="true" className="size-3.5" />{addPostLabel}</button> : null}
  </>;
}
