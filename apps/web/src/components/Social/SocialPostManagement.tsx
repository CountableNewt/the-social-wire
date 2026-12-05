"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Agent, RichText, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useForegroundFeaturePermissions } from "@/hooks/useForegroundFeaturePermissions";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import { getStoredOAuthDid } from "@/lib/auth";
import { postEditEligibility } from "@/lib/blueskyPostEditing";
import { deleteBlueskyPost, editBlueskyPost, getBlueskyPostForEdit } from "@/lib/blueskyPostManagementClient";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { rememberSocialPostChange } from "@/lib/socialPostManagementCache";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SocialPermissionRecovery } from "./SocialPermissionRecovery";
import { SocialMarkdownComposer } from "./SocialMarkdownComposer";

type EditablePost = Awaited<ReturnType<typeof getBlueskyPostForEdit>>;

export function SocialPostManagement({ post: source, moderation, className, children }: {
  post: AppBskyFeedDefs.PostView; moderation: ModerationOpts; className: string; children: ReactNode;
}) {
  const { session, getOAuthSession } = useAuth();
  const cache = useQueryClient();
  const permissions = useForegroundFeaturePermissions();
  const post = useManagedSocialPost(source, moderation.userDid);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mode, setMode] = useState<"edit" | "delete">();
  const [original, setOriginal] = useState<EditablePost>();
  const [text, setText] = useState("");
  const [confirmedEdit, setConfirmedEdit] = useState(false);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const owner = !!session && session.did === post?.author.did && moderation.userDid === session.did;
  const profile = useQuery({
    queryKey: ["blueskySocial", session?.did, "postManagementProfile"],
    enabled: owner && menuOpen,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => (await new Agent(getAtprotoNetwork().publicAppView).getProfile({ actor: session!.did })).data,
  });
  const canEdit = owner && postEditEligibility(post?.record, profile.data?.createdAt);

  function currentSession() {
    const oauth = getOAuthSession();
    if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
    if (!active.current || !owner || oauth.did !== session?.did || getStoredOAuthDid() !== oauth.did) throw new Error("Your account changed. Reopen this post.");
    return oauth;
  }

  async function open(action: "edit" | "delete") {
    if (!owner || busy.current) return;
    setMode(action);
    setError(undefined);
    setOriginal(undefined);
    setText("");
    setConfirmedEdit(false);
    if (action !== "edit") return;
    setLoading(true);
    try {
      const oauth = currentSession();
      const result = await getBlueskyPostForEdit({ session: oauth, uri: source.uri, assertCurrentAccount: () => { if (currentSession() !== oauth) throw new Error("Your account changed. Reopen this post."); } });
      setOriginal(result);
      setText(result.record.text);
    } catch (failure) {
      if (active.current) setError(postManagementError(failure));
    } finally {
      if (active.current) setLoading(false);
    }
  }

  async function save() {
    if (busy.current || !mode || !post || (mode === "edit" && (!original || !confirmedEdit))) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const oauth = currentSession();
      const assertCurrentAccount = () => { if (currentSession() !== oauth) throw new Error("Your account changed. Reopen this post."); };
      const scopes = mode === "edit" ? ["repo:app.bsky.feed.post?action=create", "repo:app.bsky.feed.post?action=delete"] : ["repo:app.bsky.feed.post?action=delete"];
      await permissions("posting", scopes, oauth);
      assertCurrentAccount();
      if (mode === "delete") {
        await deleteBlueskyPost({ session: oauth, uri: post.uri, expectedCid: post.cid, assertCurrentAccount });
        assertCurrentAccount();
        rememberSocialPostChange(cache, oauth.did, post.uri, { deleted: true });
      } else {
        const result = await editBlueskyPost({ session: oauth, uri: post.uri, expectedCid: original!.cid, text, assertCurrentAccount });
        assertCurrentAccount();
        if (!result.cid) throw new Error("The edit was submitted. Reload this post to check its status before retrying.");
        rememberSocialPostChange(cache, oauth.did, post.uri, { deleted: false, post: { ...post, cid: result.cid, record: result.record, likeCount: 0, repostCount: 0, replyCount: 0, quoteCount: 0, viewer: { ...post.viewer, like: undefined, repost: undefined } } });
      }
      setMode(undefined);
    } catch (failure) {
      if (active.current) setError(postManagementError(failure));
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }

  const rich = new RichText({ text });
  const valid = !!text.trim() && rich.graphemeLength <= 300 && rich.length <= 3000 && text !== original?.record.text;
  if (!post) return null;
  return <>
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger className={className} aria-label="More Post Actions"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40" onClick={event => event.stopPropagation()}>
        {children}
        {owner ? <>
          <DropdownMenuItem disabled={!canEdit} onClick={() => { void open("edit"); }}><Pencil className="size-4" />Edit Post</DropdownMenuItem>
          <DropdownMenuItem onClick={() => { void open("delete"); }}><Trash2 className="size-4" />Delete Post</DropdownMenuItem>
          <p className="max-w-60 px-2 py-1 text-xs text-muted-foreground">{profile.isError ? "Account age could not be verified. Reopen this menu to retry." : "One text edit within five minutes. Accounts must be at least one week old."}</p>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={!!mode} onOpenChange={value => { if (!pending && !loading && !value) setMode(undefined); }}>
      <DialogContent showCloseButton={!pending} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" onClick={event => event.stopPropagation()}>
        <DialogTitle>{mode === "delete" ? "Delete Post?" : "Edit Post"}</DialogTitle>
        <DialogDescription>{mode === "delete" ? "This permanently deletes your post. This cannot be undone." : "Edit the text once within five minutes. Photos, videos, alt text, and other attachments stay the same. Your original text remains visible in edit history."}</DialogDescription>
        {mode === "edit" ? loading ? <p role="status">Loading Original Post…</p> : original ? <>
          <SocialMarkdownComposer value={text} onChange={value => { setText(value); setConfirmedEdit(false); }} disabled={pending} />
          <p className="text-xs text-muted-foreground">{rich.graphemeLength}/300 Characters</p>
          <label className="flex items-start gap-2 rounded-xl border p-3 text-sm"><input type="checkbox" checked={confirmedEdit} disabled={pending} onChange={event => setConfirmedEdit(event.target.checked)} className="mt-1" /><span>I understand that editing recreates this post and resets its likes, reposts, and reply associations.</span></label>
        </> : null : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {error === SCOPE_RECOVERY_MESSAGE ? <SocialPermissionRecovery /> : null}
        <DialogFooter>
          <DialogClose disabled={pending || loading} className="rounded-xl border px-3 py-2">Cancel</DialogClose>
          <Button variant={mode === "delete" ? "destructive" : "default"} disabled={pending || loading || !owner || (mode === "edit" && (!valid || !confirmedEdit))} onClick={() => { void save(); }}>{pending ? "Saving…" : mode === "delete" ? "Delete Post" : "Save Edit"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

function postManagementError(error: unknown): string {
  const message = socialErrorMessage(error);
  if (message !== "This social feed could not be loaded. Please retry.") return message;
  if (error instanceof Error && /^(Your account changed|This post (changed|is no longer)|You can only|Enter some text|Your post exceeds|The edit was submitted|Relink This Delegated)/i.test(error.message)) return error.message;
  return "This post could not be changed. Please try again.";
}
