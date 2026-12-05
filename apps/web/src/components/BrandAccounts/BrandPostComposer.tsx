"use client";

import { useComposeLinkPreview } from "@/hooks/useComposeLinkPreview";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { SocialComposeLinkCard } from "@/components/Social/SocialComposeLinkCard";
import { useState, type ReactNode } from "react";
import { moderateProfile, type AppBskyActorDefs, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { postTextLength } from "@/lib/blueskyComposeClient";
import { Avatar } from "@/components/shared/Avatar";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { SocialMarkdownComposer } from "@/components/Social/SocialMarkdownComposer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";

export function BrandPostComposer({ ownerDid, session, moderation, profile, parent, pending, publish, close, assertCurrentActor, inline = false, scheduling, draft, showIdentity = true }: { draft?: { text: string; setText: (text: string) => void }; showIdentity?: boolean; scheduling?: { controls: ReactNode; submitLabel: string; pendingLabel: string; valid: boolean }; inline?: boolean; ownerDid: string; session: OAuthSession; moderation: ModerationOpts; profile: AppBskyActorDefs.ProfileViewDetailed | undefined; parent?: AppBskyFeedDefs.PostView; pending: boolean; publish: (text: string, linkPreview?: ComposeLinkPreview) => Promise<void>; close: () => void; assertCurrentActor: () => void }) {
  const [localText, setLocalText] = useState("");
  const text = draft?.text ?? localText;
  const setText = draft?.setText ?? setLocalText;
  const link = useComposeLinkPreview(text, session);
  const [error, setError] = useState<string>();
  const length = postTextLength(text);
  const profileDecision = profile ? moderateProfile(profile, moderation) : undefined;
  const avatarAllowed = profileDecision && !["filter", "blur", "noOverride"].some(flag => profileDecision.ui("avatar")[flag as "filter" | "blur" | "noOverride"]);
  const nameAllowed = profileDecision && !["filter", "blur", "noOverride"].some(flag => profileDecision.ui("displayName")[flag as "filter" | "blur" | "noOverride"]);
  async function submit() {
    if (pending || link.loading) return;
    setError(undefined);
    try { await publish(text, link.preview); close(); } catch (failure) { setError(failure instanceof Error ? failure.message : "This Post Could Not Be Published."); }
  }
  const content = <>
    {showIdentity ? <div className="flex items-center gap-2">
      <Avatar src={avatarAllowed ? socialHttpsUrl(profile?.avatar) : undefined} alt="" size={32} />
      <p className="min-w-0 break-all text-xs">{nameAllowed && profile?.displayName || (profile?.handle ? `@${profile.handle}` : "Delegated Account")}
        {nameAllowed && profile?.displayName && profile.handle ? <span className="block text-muted-foreground">@{profile.handle}</span> : null}
      </p>
    </div> : null}
    {parent ? <blockquote className="max-h-32 overflow-y-auto border-l-2 pl-3 text-sm"><span className="block text-xs text-muted-foreground">Replying to @{parent.author.handle}</span>{typeof (parent.record as { text?: unknown }).text === "string" ? String((parent.record as { text: string }).text) : "Post"}</blockquote> : null}
    <form className="min-w-0 space-y-3" onKeyDown={handlePostComposerShortcut} onSubmit={event => { event.preventDefault(); void submit(); }}>
      <SocialMarkdownComposer label="Delegated Post Text" autoFocus value={text} onChange={setText} disabled={pending} placeholder="Write a Post…" suggestionActor={{ ownerDid, session, moderation, assertCurrentActor }} />
      <SocialComposeLinkCard {...link} disabled={pending} />
      <p className="text-right text-xs text-muted-foreground">{length.graphemes}/300</p>{scheduling?.controls}{error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}<div className="flex justify-end gap-2"><DialogClose disabled={pending} className="rounded-xl border px-3 py-2">Cancel</DialogClose><Button type="submit" disabled={pending || link.loading || !text.trim() || length.graphemes > 300 || length.bytes > 3000 || scheduling?.valid === false}>{pending ? scheduling?.pendingLabel || "Publishing…" : scheduling?.submitLabel || (parent ? "Post Reply" : "Post")}</Button></div>
    </form>
  </>;
  if (inline) return content;
  return <Dialog open onOpenChange={value => { if (!value && !pending) close(); }}><DialogContent showCloseButton={!pending} className="sm:max-w-xl"><DialogTitle>{parent ? "Reply as Delegated Account" : "Compose as Delegated Account"}</DialogTitle><DialogDescription>Publishing as {profile?.handle ? `@${profile.handle}` : "the delegated account"}</DialogDescription>{content}</DialogContent></Dialog>;
}
