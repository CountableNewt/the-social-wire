"use client";

import { useState } from "react";
import { AppBskyFeedDefs } from "@atproto/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBrandAccountSession } from "@/hooks/useBrandAccounts";
import { getBlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { getBlueskyPostThread, setBlueskyPostEngagement } from "@/lib/blueskyPostClient";
import { setBlueskyBookmark } from "@/lib/blueskyBookmarksClient";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SocialComposeAccountPicker } from "./SocialComposeAccountPicker";
import { moderateSocialPost } from "./socialModeration";

const labels = {
  like: ["Like", "Unlike"],
  repost: ["Repost", "Undo Repost"],
  bookmark: ["Bookmark", "Remove Bookmark"],
  reply: ["Reply", "Reply"],
  quote: ["Quote", "Quote"],
};
export type AccountAction = keyof typeof labels;

type Props = {
  action: AccountAction;
  ownerDid: string;
  accounts: string[];
  post: AppBskyFeedDefs.PostView;
  personalActive: boolean;
  personalPending: boolean;
  onPersonal: () => void;
  onCompose: (mode: "reply" | "quote", actor: string) => void;
  onClose: () => void;
};

export function SocialActionAccountDialog({ action, ownerDid, accounts, post, personalActive, personalPending, onPersonal, onCompose, onClose }: Props) {
  const [actor, setActor] = useState(ownerDid);
  const personal = actor === ownerDid;
  const compose = action === "reply" || action === "quote";
  const delegated = !personal && !compose && accounts.includes(actor);
  const connection = useBrandAccountSession(ownerDid, actor, delegated);
  const { session, assertCurrentActor } = connection;
  const cache = useQueryClient();
  const key = ["brandAccounts", ownerDid, actor, connection.generation];
  // A personal viewer record cannot tell us whether the delegate would undo an action.
  const target = useQuery({
    queryKey: [...key, "actionTarget", post.uri, post.cid],
    enabled: delegated && !!session,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!session) throw new Error("Account Unavailable.");
      assertCurrentActor();
      const { moderation } = await getBlueskySocialCatalog(session, signal, { includeFeeds: false });
      assertCurrentActor();
      const { thread } = await getBlueskyPostThread({ session, moderation, uri: post.uri, depth: 0, parentHeight: 0, signal });
      assertCurrentActor();
      if (!AppBskyFeedDefs.isThreadViewPost(thread) || thread.post.uri !== post.uri || thread.post.cid !== post.cid)
        throw new Error("This Post Changed or Is Unavailable.");
      const visibility = moderateSocialPost(thread.post, moderation).ui("contentList");
      if (visibility.filter || visibility.blur || visibility.noOverride) throw new Error("This Post Is Unavailable for This Account.");
      return { moderation, viewer: thread.post.viewer };
    },
  });
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!session || !target.data || action === "reply" || action === "quote") throw new Error("Account Unavailable.");
      assertCurrentActor();
      const { moderation, viewer } = target.data;
      const subject = { session, moderation, uri: post.uri, cid: post.cid };
      if (action === "bookmark") await setBlueskyBookmark({ ...subject, saved: !viewer?.bookmarked });
      else await setBlueskyPostEngagement({ ...subject, kind: action, existingUri: viewer?.[action] });
    },
    onSuccess: () => {
      onClose();
      void cache.invalidateQueries({ queryKey: ["brandAccounts", ownerDid, actor], refetchType: "none" });
    },
  });
  const viewer = target.data?.viewer;
  const active = personal ? personalActive : action === "bookmark" ? viewer?.bookmarked :
    action === "like" || action === "repost" ? viewer?.[action] : false;
  const error = mutation.isError ? "This action could not be completed. Check the selected account’s permissions and try again."
    : delegated && (connection.error || target.isError) ? "This post is unavailable for the selected account. Try another account or reopen the post."
    : undefined;
  const disabled = personal ? personalPending : !accounts.includes(actor) ||
    (!compose && (!session || !target.isSuccess || target.isFetching || mutation.isPending));

  function confirm() {
    if (disabled) return;
    if (action === "reply" || action === "quote") onCompose(action, actor);
    else if (personal) onPersonal();
    else return mutation.mutate();
    onClose();
  }

  return <Dialog open onOpenChange={open => { if (!open && !mutation.isPending) onClose(); }}>
    <DialogContent className="sm:max-w-sm" onClick={event => event.stopPropagation()}>
      <DialogTitle>{labels[action][0]} As</DialogTitle>
      <DialogDescription>Choose an account for this action.</DialogDescription>
      <SocialComposeAccountPicker label="Act As" ownerDid={ownerDid} accounts={accounts} actorDid={actor}
        disabled={mutation.isPending} onChange={did => { mutation.reset(); setActor(did); }} />
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> :
        delegated && !target.data ? <p role="status">Loading Account…</p> : null}
      <div className="flex justify-end gap-2">
        <DialogClose disabled={mutation.isPending} className="px-3 text-sm">Cancel</DialogClose>
        <Button disabled={disabled} onClick={confirm}>{labels[action][active ? 1 : 0]}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
