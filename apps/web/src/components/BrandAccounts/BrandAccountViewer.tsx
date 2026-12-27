"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { memo, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePageReadDelay } from "@/hooks/usePageReadDelay";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { AppBskyFeedDefs, moderateProfile, type AppBskyActorDefs, type AppBskyFeedDefs as FeedTypes } from "@atproto/api";
import { CheckCheck, Heart, KeyRound, MessageCircle, RefreshCw, Repeat2, SquarePen } from "lucide-react";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import type { BrandAccountPublicProfile } from "@/lib/brandAccounts/brandAccountPublicProfile";
import { notificationIdentity, notificationPostUri, notificationReadBoundary } from "@/lib/blueskySocialDiscoveryClient";
import { groupSocialNotifications, type SocialNotificationGroup } from "@/lib/socialNotificationGrouping";
import { moderateSocialNotification } from "@/lib/socialNotificationModeration";
import { socialModerationScope } from "@/lib/socialQueryScope";
import { SocialContentWarning } from "@/components/Social/SocialContentWarning";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SocialNotificationGroupHeader } from "@/components/Social/SocialNotificationGroupHeader";
import { linkBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";
import { ProfileEditorDialog, type ProfileEditSavedResult } from "@/components/Account/ProfileEditorDialog";
import { Avatar } from "@/components/shared/Avatar";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { SocialActionAccountDialog, type AccountAction } from "@/components/Social/SocialActionAccountDialog";
import { SocialPostCard } from "@/components/Social/SocialPostCard";
import { SocialPostMenu } from "@/components/Social/SocialPostMenu";
import { SocialReplyContext } from "@/components/Social/SocialReplyContext";
import { moderateSocialPost } from "@/components/Social/socialModeration";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { SocialPostComposeDialog } from "@/components/Social/SocialPostComposeDialog";
import { BrandPostComposer } from "./BrandPostComposer";
import { useBrandAccountSocial } from "./useBrandAccountSocial";

type NotificationListRow = {
  group: SocialNotificationGroup;
  content: ReactNode;
};

export type DelegatedNotificationSource = {
  recipient: string;
  rows: NotificationListRow[];
  status: ReactNode;
  unread: number | undefined;
  loading: boolean;
  refreshing: boolean;
  paging: boolean;
  refresh: () => void;
  markSeen?: (seenAt: string) => void;
  loadMore?: () => void;
};

export type ReportDelegatedNotifications = (did: string, source?: DelegatedNotificationSource) => void;

export const BrandAccountViewer = memo(function BrandAccountViewer({ ownerDid, brandDid, reportNotifications }: {
  ownerDid: string;
  brandDid: string;
  reportNotifications?: ReportDelegatedNotifications;
}) {
  const terms = useSocialTerminology();
  const cache = useQueryClient();
  const accounts = useBrandAccounts(ownerDid);
  const notificationsOnly = !!reportNotifications;
  const [tab, setTab] = useState<"posts" | "notifications">("notifications");
  const [threadUri, setThreadUri] = useState<string>();
  const [compose, setCompose] = useState<{ mode?: "reply" | "quote"; parent?: FeedTypes.PostView; actor?: string }>();
  const [actionDialog, setActionDialog] = useState<{ action: AccountAction; post: FeedTypes.PostView }>();
  const [reauthorizing, setReauthorizing] = useState(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const brand = useBrandAccountSocial(ownerDid, brandDid, threadUri, { includePosts: !notificationsOnly });
  const unreadCount = brand.connection.session && brand.moderation && !brand.unread.isError ? brand.unread.data : undefined;
  const { moderation, connection, mutation } = brand;
  // Reading marks an identified boundary as seen without a click, so that failure stays with the list and pauses it.
  // Button failures are announced by `act`, and the composer shows its own.
  const seenError = mutation.variables?.kind === "seen" && mutation.variables.seenAt ? mutation.error?.message : undefined;
  const error = connection.error ?? brand.catalog.error?.message ?? brand.profile.error?.message ?? brand.unread.error?.message ?? (tab === "posts" ? brand.posts.error?.message : brand.notifications.error?.message) ?? seenError;
  const profile = brand.profile.data;
  const showAvatar = profile && moderation && !["filter", "blur", "noOverride"].some(flag => moderateProfile(profile, moderation).ui("avatar")[flag as "filter" | "blur" | "noOverride"]);
  const safeName = profile && moderation && !["filter", "blur", "noOverride"].some(flag => moderateProfile(profile, moderation).ui("displayName")[flag as "filter" | "blur" | "noOverride"]) ? profile.displayName : undefined;
  function announceFailure(id: string, title: string, failure: unknown) {
    if (!mounted.current) return;
    const message = failure instanceof Error ? failure.message : undefined;
    toast.error(title, { id, description: notificationsOnly ? [recipient, message].filter(Boolean).join(": ") : message });
  }
  function act(id: string, title: string, action: Parameters<typeof mutation.mutateAsync>[0]) {
    toast.close(id);
    void mutation.mutateAsync(action).catch(failure => announceFailure(id, title, failure));
  }
  const actorScope: SocialActorScope = {
    ownerDid,
    actorDid: brandDid,
    isDelegated: true,
    getOAuthSession: () => connection.session,
    sessionGeneration: connection.generation,
    assertCurrentActor: connection.assertCurrentActor,
  };
  function chooseAccount(event: MouseEvent, post: FeedTypes.PostView) {
    if (!accounts.length || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>("[data-social-action], [data-actor-action]");
    if (!target || target.matches(":disabled, [aria-disabled=true], [data-disabled]")) return;
    const kind = target.dataset.actorAction ?? target.dataset.socialAction;
    if (kind !== "like" && kind !== "reply" && kind !== "repost" && kind !== "quote" && kind !== "bookmark") return;
    event.preventDefault();
    event.stopPropagation();
    setActionDialog({ action: kind, post });
  }
  const menuButton = "inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg px-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50";
  function actions(post: FeedTypes.PostView) {
    const interaction = brand.interactions[post.uri] ?? post.viewer;
    return <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-sm text-muted-foreground" onContextMenu={event => chooseAccount(event, post)} aria-label={`${terms.post} Actions`}>
      <div className="flex flex-wrap items-center gap-5">
        <button type="button" data-social-action="reply" disabled={mutation.isPending} className="flex items-center gap-2 rounded-lg p-1 hover:bg-blue-500/15" onClick={() => setCompose({ mode: "reply", parent: post, actor: brandDid })} aria-label="Reply as Delegated Account"><MessageCircle className="size-4" />{post.replyCount ?? 0}</button>
        <button type="button" data-actor-action="repost" disabled={mutation.isPending} aria-pressed={!!interaction?.repost} className="flex items-center gap-2 rounded-lg p-1 hover:bg-green-500/15" aria-label="Repost as Delegated Account" onClick={() => { act(`brand-repost-${brandDid}-${post.uri}`, "Could Not Update Repost", { kind: "repost", post }); }}><Repeat2 className="size-4" />{post.repostCount ?? 0}</button>
        <button type="button" data-social-action="like" disabled={mutation.isPending} aria-pressed={!!interaction?.like} className="flex items-center gap-2 rounded-lg p-1 hover:bg-pink-500/15" aria-label="Like as Delegated Account" onClick={() => { act(`brand-like-${brandDid}-${post.uri}`, "Could Not Update Like", { kind: "like", post }); }}><Heart className={`size-4 ${interaction?.like ? "fill-current text-rose-500" : ""}`} />{post.likeCount ?? 0}</button>
      </div>
      <SocialPostMenu uri={post.uri} post={post} moderation={moderation} actor={actorScope} onActAs={accounts.length > 0 ? kind => setActionDialog({ action: kind, post }) : undefined} className={menuButton} />
    </div>;
  }
  function card(item: FeedTypes.FeedViewPost) {
    if (!moderation) return null;
    const decision = moderateSocialPost(item.post, moderation).ui("contentList");
    if (decision.filter) return null;
    const grouped = !!item.reply && !decision.blur && !decision.noOverride;
    const root = item.reply?.root;
    const threadUri = root && "uri" in root && typeof root.uri === "string" ? root.uri : item.post.uri;
    return <div key={item.post.uri} className={`space-y-2 ${grouped ? "rounded-2xl border bg-card p-4" : ""}`}>{grouped && item.reply ? <SocialReplyContext reply={item.reply} postUri={item.post.uri} moderation={moderation} onOpenPost={post => setThreadUri(post.uri)} onShowThread={() => setThreadUri(threadUri)} /> : null}<SocialPostCard embedded={grouped} item={item} moderation={moderation} onOpen={() => setThreadUri(item.post.uri)} onOpenPost={post => setThreadUri(post.uri)} actions={actions(item.post)} /></div>;
  }
  const pages = brand.notifications.data?.pages ?? [];
  const readBoundary = notificationReadBoundary(pages.flatMap(page => page.notifications));
  usePageReadDelay(readBoundary ? `${ownerDid}:${brandDid}:${connection.generation}:${readBoundary}` : undefined,
    tab === "notifications" && !threadUri && !!moderation && !!brand.notifications.data && !error && !mutation.isPending,
    () => mutation.mutate({ kind: "seen", seenAt: readBoundary }));
  const posts = new Map(pages.flatMap(page => page.posts).map(post => [post.uri, post]));
  const unavailablePosts = new Set(pages.flatMap(page => page.unavailablePostUris ?? []));
  const notifications = moderation ? pages.flatMap(page => page.notifications).filter(notification =>
    moderateSocialNotification(notification, posts, unavailablePosts, moderation).visible) : [];
  const notificationRows = groupSocialNotifications(notifications).map(group => {
    const uri = notificationPostUri(group.latest);
    const { item, warning } = moderateSocialNotification(group.latest, posts, unavailablePosts, moderation!);
    const body = item ? card(item) : uri ? <Button size="sm" variant="outline" onClick={() => setThreadUri(uri)}>View {terms.post}</Button> : null;
    return {
      group,
      content: <>
        <SocialNotificationGroupHeader group={group} moderation={moderation!} />
        {body ? <SocialContentWarning key={`${notificationIdentity(group.latest)}:${socialModerationScope(moderation)}`} decision={warning} label="Post">{body}</SocialContentWarning> : null}
      </>,
    };
  });
  const ownPosts = new Map(brand.posts.data?.pages.flatMap(page => page.feed).map(item => [item.post.uri, item]) ?? []);
  const thread = AppBskyFeedDefs.isThreadViewPost(brand.thread.data?.thread) ? brand.thread.data.thread as FeedTypes.ThreadViewPost : undefined;
  const recipient = profile?.handle ? `@${profile.handle}` : "Delegated Account";
  function reauthorize() {
    setReauthorizing(true);
    toast.close(`brand-authorization-${brandDid}`);
    void linkBrandAccount(ownerDid, brandDid).catch(failure => {
      announceFailure(`brand-authorization-${brandDid}`, "Authorization Could Not Be Opened", failure);
      setReauthorizing(false);
    });
  }
  const reauthorizeButton = <Button size="sm" variant="outline" disabled={reauthorizing} onClick={reauthorize}>{reauthorizing ? "Authorizing…" : "Reauthorize Account"}</Button>;
  async function handleProfileSaved({ displayName, description, avatar, banner, avatarUrl, bannerUrl, assertCurrent }: ProfileEditSavedResult) {
    const profileKey = [...(brand.key ?? ["brandAccounts", ownerDid, brandDid, connection.generation]), "profile"] as const;
    const appView = getAtprotoNetwork().publicAppView;
    const publicProfileKey = ["brandPublicProfile", brandDid, appView] as const;
    await Promise.all([
      cache.cancelQueries({ queryKey: profileKey, exact: true }),
      cache.cancelQueries({ queryKey: publicProfileKey, exact: true }),
    ]);
    assertCurrent();
    cache.setQueryData<AppBskyActorDefs.ProfileViewDetailed | undefined>(profileKey, previous => {
      const base = previous ?? profile;
      if (!base) return previous;
      return {
        ...base,
        did: brandDid,
        displayName,
        description,
        ...(avatar !== undefined ? { avatar: avatarUrl } : {}),
        ...(banner !== undefined ? { banner: bannerUrl } : {}),
      };
    });
    cache.setQueryData<BrandAccountPublicProfile | undefined>(publicProfileKey, previous => {
      const handle = previous?.handle ?? profile?.handle;
      if (!handle) return previous;
      return {
        ...previous,
        did: brandDid,
        handle,
        displayName: displayName.trim() || undefined,
        ...(avatar !== undefined ? { avatar: avatarUrl } : {}),
      };
    });
    void cache.invalidateQueries({ queryKey: ["blueskySocial", ownerDid] });
    void cache.invalidateQueries({ queryKey: profileKey, exact: true, refetchType: "none" });
    void cache.invalidateQueries({ queryKey: publicProfileKey, exact: true, refetchType: "none" });
    toast.success("Profile Saved");
  }
  const status = error ? (
    <div role="alert" className="space-y-2 rounded-xl border p-3">
      <p className="text-sm">{notificationsOnly ? `${recipient}: ` : ""}{error}</p>
      <div className="flex flex-wrap items-center gap-2">
        {notificationsOnly && reauthorizeButton}
        {connection.error ? (
          <Button size="sm" onClick={connection.retry}>Reconnect Account</Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => { if (seenError && mutation.variables) mutation.mutate(mutation.variables); else void brand.refresh(); }}>Retry</Button>
        )}
      </div>
    </div>
  ) : null;
  const conversation = <>{brand.thread.isPending ? <p role="status">Loading Conversation…</p> : brand.thread.error ? <p role="alert">{brand.thread.error.message}</p> : thread ? <>{AppBskyFeedDefs.isThreadViewPost(thread.parent) ? card({ post: thread.parent.post }) : null}{card({ post: thread.post })}{thread.replies?.filter(AppBskyFeedDefs.isThreadViewPost).map(reply => card({ post: reply.post }))}</> : <p>This Conversation Is Unavailable.</p>}</>;
  const closeComposer = () => setCompose(undefined);
  const composer = compose?.parent && moderation
    ? <SocialPostComposeDialog mode={compose.mode ?? "reply"} initialActor={compose.actor ?? brandDid} post={compose.parent} moderation={moderation} onClose={closeComposer} />
    : compose && moderation && connection.session
      ? <BrandPostComposer ownerDid={ownerDid} session={connection.session} moderation={moderation} profile={profile}
          pending={mutation.isPending} assertCurrentActor={connection.assertCurrentActor}
          publish={(text, linkPreview, media, quoteTo) => mutation.mutateAsync({ kind: "post", text, linkPreview, media, quoteTo })} close={closeComposer} />
      : null;
  const activeDialogInteraction = actionDialog ? (brand.interactions[actionDialog.post.uri] ?? actionDialog.post.viewer) : undefined;
  const accountDialog = actionDialog && accounts.length > 0 ? (
    <SocialActionAccountDialog
      action={actionDialog.action}
      ownerDid={ownerDid}
      accounts={accounts}
      post={actionDialog.post}
      currentActorDid={actionDialog.action === "bookmark" ? null : brandDid}
      initialActorDid={brandDid}
      personalActive={actionDialog.action === "like" ? !!activeDialogInteraction?.like : !!activeDialogInteraction?.repost}
      personalPending={mutation.isPending}
      onPersonal={() => {
        if (actionDialog.action === "like") {
          act(`brand-like-${brandDid}-${actionDialog.post.uri}`, "Could Not Update Like", { kind: "like", post: actionDialog.post });
        } else if (actionDialog.action === "repost") {
          act(`brand-repost-${brandDid}-${actionDialog.post.uri}`, "Could Not Update Repost", { kind: "repost", post: actionDialog.post });
        }
      }}
      onCompose={(mode, actor) => setCompose({ mode, parent: actionDialog.post, actor })}
      onClose={() => setActionDialog(undefined)}
    />
  ) : null;

  // Each keyed viewer keeps its own session and actions. The list owns row order.
  useLayoutEffect(() => {
    if (!reportNotifications) return;
    reportNotifications(brandDid, {
      recipient,
      rows: notificationRows,
      status,
      unread: unreadCount,
      loading: !error && (!moderation || brand.notifications.isPending),
      refreshing: brand.catalog.isFetching || brand.notifications.isRefetching,
      paging: brand.notifications.isFetchingNextPage,
      refresh: () => { void brand.refresh(); },
      markSeen: moderation && brand.notifications.data && !mutation.isPending
        ? seenAt => mutation.mutate({ kind: "seen", seenAt })
        : undefined,
      loadMore: moderation && brand.notifications.hasNextPage
        ? () => { void brand.notifications.fetchNextPage(); }
        : undefined,
    });
  });
  useLayoutEffect(() => () => reportNotifications?.(brandDid), [brandDid, reportNotifications]);

  if (notificationsOnly) return <>
    {threadUri && moderation ? <Dialog open onOpenChange={open => { if (!open) setThreadUri(undefined); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle>{terms.post} Conversation · {recipient}</DialogTitle>
        {conversation}
      </DialogContent>
    </Dialog> : null}
    {accountDialog}
    {composer}
  </>;

  const isRefreshing = Boolean(
    brand.catalog.isFetching ||
    brand.profile.isRefetching ||
    (tab === "posts" ? brand.posts.isRefetching : brand.notifications.isRefetching),
  );

  return <div className="mx-auto max-w-2xl space-y-4 pb-4">
    <header className="rounded-2xl border bg-card">
      <div className="space-y-3 p-4">
        <div className="flex items-center gap-3">
          <Avatar src={showAvatar ? socialHttpsUrl(profile?.avatar) : undefined} alt="" size={44} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold">{safeName || profile?.handle || "Linked Delegated Account"}</h2>
            <p className="break-all text-xs text-muted-foreground">Acting as {profile?.handle ? `@${profile.handle} · ` : ""}{brandDid}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!moderation || mutation.isPending} onClick={() => setCompose({})}>
            <SquarePen data-icon="inline-start" aria-hidden="true" />
            Compose {terms.post}
          </Button>
          <ProfileEditorDialog
            key={`${ownerDid}:${brandDid}:${connection.generation}`}
            did={brandDid}
            getOAuthSession={() => connection.session ?? null}
            assertCurrent={connection.assertCurrentActor}
            currentAvatarUrl={socialHttpsUrl(profile?.avatar)}
            currentBannerUrl={socialHttpsUrl(profile?.banner)}
            description={profile?.handle ? `Update the public Bluesky profile for @${profile.handle}.` : "Update this delegated account's public Bluesky profile."}
            triggerSize="sm"
            triggerDisabled={!connection.session || mutation.isPending}
            missingSessionMessage="Reconnect This Delegated Account to Edit Its Profile."
            accountChangedMessage="The Acting Account Changed. Reopen Delegated Accounts."
            onSaved={handleProfileSaved}
          />
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground sm:ml-auto"
            disabled={reauthorizing}
            onClick={reauthorize}
          >
            <KeyRound data-icon="inline-start" aria-hidden="true" />
            {reauthorizing ? "Authorizing…" : "Reauthorize Account"}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-2.5">
        <div
          role="tablist"
          aria-label="Delegated Account Views"
          className="inline-flex items-center gap-1 rounded-xl border border-border/60 bg-muted/70 p-1 dark:bg-background/60"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "notifications"}
            onClick={() => setTab("notifications")}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[0.8rem] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
              tab === "notifications"
                ? "bg-background text-foreground shadow-sm dark:bg-muted"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>Notifications</span>
            {brand.unread.data != null ? (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums ${
                  brand.unread.data > 0
                    ? "bg-primary/15 text-primary"
                    : "bg-foreground/10 text-muted-foreground"
                }`}
              >
                {brand.unread.data}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "posts"}
            onClick={() => setTab("posts")}
            className={`inline-flex h-7 items-center rounded-lg px-2.5 text-[0.8rem] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
              tab === "posts"
                ? "bg-background text-foreground shadow-sm dark:bg-muted"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {terms.posts}
          </button>
        </div>
        <div className="flex items-center gap-1">
          {tab === "notifications" ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              disabled={!moderation || mutation.isPending}
              onClick={() => { act(`brand-seen-${brandDid}`, "Could Not Mark Notifications Read", { kind: "seen" }); }}
            >
              <CheckCheck data-icon="inline-start" aria-hidden="true" />
              Mark Notifications Read
            </Button>
          ) : null}
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            aria-label="Refresh"
            title="Refresh"
            disabled={!moderation || mutation.isPending}
            onClick={() => { void brand.refresh(); }}
          >
            <RefreshCw className={isRefreshing ? "animate-spin" : undefined} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </header>
    {status}
    {!moderation ? !error ? <p role="status" className="p-8 text-center">Loading Delegated Account…</p> : null : threadUri ? <section className="space-y-3">
      <Button variant="outline" size="sm" onClick={() => setThreadUri(undefined)}>Back</Button>
      <h3 className="font-semibold">{terms.post} Conversation</h3>
      {conversation}
    </section> : tab === "posts" ? <>
      {[...ownPosts.values()].map(card)}
      {brand.posts.isPending ? <p role="status">Loading {terms.posts}…</p> : !ownPosts.size ? <p>No {terms.posts} Yet</p> : null}
      {brand.posts.hasNextPage ? <Button variant="outline" disabled={brand.posts.isFetchingNextPage} onClick={() => { void brand.posts.fetchNextPage(); }}>Load More {terms.posts}</Button> : null}
    </> : <>
      {notificationRows.map(({ group, content }) => <section key={group.key} className="space-y-3 rounded-2xl border p-3">{content}</section>)}
      {brand.notifications.isPending ? <p role="status">Loading Notifications…</p> : !notifications.length ? <p>No Notifications Yet</p> : null}
      {brand.notifications.hasNextPage ? <Button variant="outline" disabled={brand.notifications.isFetchingNextPage} onClick={() => { void brand.notifications.fetchNextPage(); }}>Load More Notifications</Button> : null}
    </>}
    {accountDialog}
    {composer}
  </div>;
});
