"use client";

import { useRef, useState } from "react";
import type { AppBskyActorDefs, AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Ban, BellOff, Flag, VolumeX } from "lucide-react";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { moderationActionError, useSocialModerationActions } from "@/hooks/useSocialModerationActions";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { socialReportingAvailable, type SocialReportSubject } from "@/lib/socialAccountModerationClient";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";
import { SocialReportDialog } from "./SocialReportDialog";

type ReportTarget = { title: string; subject: SocialReportSubject };

/**
 * Moderation actions for an account and, when given, one of its posts.
 * Render `dialogs` beside the menu: menu contents unmount as soon as an item is chosen.
 */
export function useSocialModerationMenu({ account, post, moderation, actor }: {
  account: Pick<AppBskyActorDefs.ProfileView, "did" | "handle" | "viewer">;
  post?: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  actor?: SocialActorScope;
}) {
  const terms = useSocialTerminology();
  const actions = useSocialModerationActions(actor);
  const [confirmsBlock, setConfirmsBlock] = useState(false);
  const [report, setReport] = useState<ReportTarget>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const busy = useRef(false);

  if (!actions.viewerDid || actions.viewerDid !== moderation.userDid) return { items: null, dialogs: null };

  const { did, viewer } = account;
  const own = did === actions.viewerDid;
  const mutedByList = !!viewer?.mutedByList;
  const blockedByList = !!viewer?.blockingByList;
  const blocked = !!viewer?.blocking;
  const rootUri = post ? threadRootUri(post) : undefined;
  const threadMuted = !!post?.viewer?.threadMuted;

  async function submit(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try { await work(); }
    catch (failure) { setError(moderationActionError(failure)); }
    finally { busy.current = false; setPending(false); }
  }

  const block = () => submit(async () => {
    await actions.perform({ kind: "blockAccount", did });
    setConfirmsBlock(false);
    toast.success("Account Blocked", { id: "social-moderation-action" });
  });

  const sendReport = (target: ReportTarget, reasonType: string, reason: string) => submit(async () => {
    await actions.perform({ kind: "report", subject: target.subject, reasonType, reason });
    setReport(undefined);
    toast.success("Report Sent to Bluesky Moderation", { id: "social-moderation-action" });
  });

  const openReport = (target: ReportTarget) => { setError(undefined); setReport(target); };

  const items = <>
    {rootUri || !own ? <DropdownMenuSeparator /> : null}
    {rootUri ? <DropdownMenuItem onClick={() => { void actions.run({ kind: threadMuted ? "unmuteThread" : "muteThread", rootUri }); }}>
      <BellOff className="size-4" />{threadMuted ? "Unmute Thread" : "Mute Thread"}
    </DropdownMenuItem> : null}
    {!own ? <>
      <DropdownMenuItem disabled={mutedByList} onClick={() => { void actions.run({ kind: viewer?.muted ? "unmuteAccount" : "muteAccount", did }); }}>
        <VolumeX className="size-4" />{mutedByList ? "Muted by List" : viewer?.muted ? "Unmute Account" : "Mute Account"}
      </DropdownMenuItem>
      {blocked && !blockedByList
        ? <DropdownMenuItem onClick={() => { void actions.run({ kind: "unblockAccount", did, blockingUri: viewer?.blocking }); }}><Ban className="size-4" />Unblock Account</DropdownMenuItem>
        : <DropdownMenuItem variant="destructive" disabled={blockedByList} onClick={() => { setError(undefined); setConfirmsBlock(true); }}><Ban className="size-4" />{blockedByList ? "Blocked by List" : "Block Account"}</DropdownMenuItem>}
      {socialReportingAvailable() ? <>
        {post ? <DropdownMenuItem variant="destructive" onClick={() => openReport({ title: `Report ${terms.post}`, subject: { uri: post.uri, cid: post.cid } })}><Flag className="size-4" />Report {terms.post}</DropdownMenuItem> : null}
        <DropdownMenuItem variant="destructive" onClick={() => openReport({ title: "Report Account", subject: { did } })}><Flag className="size-4" />Report Account</DropdownMenuItem>
      </> : null}
    </> : null}
  </>;

  const dialogs = <>
    <Dialog open={confirmsBlock} onOpenChange={open => { if (!open && !pending) setConfirmsBlock(false); }}>
      <DialogContent showCloseButton={!pending} onClick={event => event.stopPropagation()}>
        <DialogTitle>Block Account?</DialogTitle>
        <DialogDescription>{account.handle ? `@${account.handle}` : "This account"} will not be able to reply to, mention, or follow you, and you will not see each other’s posts. Blocks are public and apply across Bluesky.</DialogDescription>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <DialogClose disabled={pending} render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant="destructive" disabled={pending} onClick={() => { void block(); }}>{pending ? "Blocking…" : "Block Account"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {report ? <SocialReportDialog title={report.title} pending={pending} error={error} onClose={() => setReport(undefined)} onSubmit={(reasonType, reason) => { void sendReport(report, reasonType, reason); }} /> : null}
  </>;

  return { items, dialogs };
}

function threadRootUri(post: AppBskyFeedDefs.PostView): string {
  const record = validateSocialPostRecord(post.record);
  return record.success ? record.value.reply?.root.uri ?? post.uri : post.uri;
}
