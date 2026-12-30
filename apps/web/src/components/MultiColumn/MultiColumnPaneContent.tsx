"use client";

import dynamic from "next/dynamic";
import { Suspense, useMemo } from "react";
import { SocialHomeAccountProvider } from "@/contexts/SocialHomeAccountContext";
import { SocialPaneFeedProvider } from "@/contexts/SocialPaneFeedContext";
import { useAuth } from "@/hooks/useAuth";
import {
  SOCIAL_FOLLOWING_FEED,
  type SocialFeed,
} from "@/lib/blueskySocialClient";
import type { MultiColumnPane } from "@/lib/multiColumn/types";
import { floatingSidebarClassName } from "@/components/shared/floatingSidebarStyles";
import { SocialFeeds } from "@/components/Social/SocialFeeds";
import { SocialTimelineSkeleton } from "@/components/Social/SocialTimelineSkeleton";
import { MultiColumnPublicationsSidebar } from "./MultiColumnPublicationsSidebar";

const SocialTimeline = dynamic(
  () => import("@/components/Social/SocialTimeline").then((m) => m.SocialTimeline),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialExplore = dynamic(
  () => import("@/components/Social/SocialExplore").then((m) => m.SocialExplore),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialNotifications = dynamic(
  () =>
    import("@/components/Social/SocialNotifications").then(
      (m) => m.SocialNotifications,
    ),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialMessages = dynamic(
  () => import("@/components/Social/SocialMessages").then((m) => m.SocialMessages),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialBookmarks = dynamic(
  () => import("@/components/Social/SocialBookmarks").then((m) => m.SocialBookmarks),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialDrafts = dynamic(
  () => import("@/components/Social/SocialDrafts").then((m) => m.SocialDrafts),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialLists = dynamic(
  () => import("@/components/Social/SocialLists").then((m) => m.SocialLists),
  { loading: () => <SocialTimelineSkeleton /> },
);
const SocialFeedDirectory = dynamic(
  () =>
    import("@/components/Social/SocialFeedDirectory").then(
      (m) => m.SocialFeedDirectory,
    ),
  { loading: () => <SocialTimelineSkeleton /> },
);
const LivePostsWorkspace = dynamic(
  () =>
    import("@/components/LivePosts/LivePostsWorkspace").then(
      (m) => m.LivePostsWorkspace,
    ),
);
const SavedLinksBrowser = dynamic(
  () =>
    import("@/components/SavedLinks/SavedLinksBrowser").then(
      (m) => m.SavedLinksBrowser,
    ),
);
const ReadPubPage = dynamic(() => import("@/app/read/[...pubId]/ReadPubPage"));
const ArticlesWorkspace = dynamic(
  () =>
    import("@/components/Articles/ArticlesWorkspace").then(
      (m) => m.ArticlesWorkspace,
    ),
);
const LivestreamWorkspace = dynamic(
  () =>
    import("@/components/Livestream/LivestreamWorkspace").then(
      (m) => m.LivestreamWorkspace,
    ),
);
const BrandAccountsWorkspace = dynamic(
  () =>
    import("@/components/BrandAccounts/BrandAccountsWorkspace").then(
      (m) => m.BrandAccountsWorkspace,
    ),
);
const ContentCalendarWorkspace = dynamic(
  () =>
    import("@/components/ContentCalendar/ContentCalendarWorkspace").then(
      (m) => m.ContentCalendarWorkspace,
    ),
);
const AnalyticsWorkspace = dynamic(
  () =>
    import("@/components/Analytics/AnalyticsWorkspace").then(
      (m) => m.AnalyticsWorkspace,
    ),
);
const PodcastLibrary = dynamic(
  () =>
    import("@/components/Podcasts/PodcastLibrary").then((m) => m.PodcastLibrary),
);
const StreamsPage = dynamic(() => import("@/app/media/streams/page"));
const MinisPage = dynamic(() => import("@/app/media/minis/page"));

function parseStoredFeedTarget(raw?: string): SocialFeed {
  if (!raw) return SOCIAL_FOLLOWING_FEED;
  try {
    const parsed = JSON.parse(raw) as Partial<SocialFeed>;
    if (
      (parsed.kind === "following" ||
        parsed.kind === "feed" ||
        parsed.kind === "list") &&
      typeof parsed.uri === "string" &&
      typeof parsed.name === "string"
    ) {
      return {
        kind: parsed.kind,
        uri: parsed.uri,
        name: parsed.name,
        pinned: Boolean(parsed.pinned),
        ...(typeof parsed.avatar === "string" ? { avatar: parsed.avatar } : {}),
      };
    }
  } catch {
    // Fall back to Following feed cleanly.
  }
  return SOCIAL_FOLLOWING_FEED;
}

type StoredReaderTarget =
  | { kind: "pub"; pubId: string }
  | { kind: "folder"; folderRkey: string };

function parseStoredReaderTarget(raw?: string): StoredReaderTarget | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredReaderTarget>;
    if (
      parsed.kind === "pub" &&
      typeof parsed.pubId === "string" &&
      parsed.pubId.trim()
    ) {
      return { kind: "pub", pubId: parsed.pubId };
    }
    if (
      parsed.kind === "folder" &&
      typeof parsed.folderRkey === "string" &&
      parsed.folderRkey.trim()
    ) {
      return { kind: "folder", folderRkey: parsed.folderRkey };
    }
  } catch {
    // Fall back to the top-level Subscribed/Following aggregate feed.
  }
  return null;
}

interface MultiColumnPaneContentProps {
  pane: MultiColumnPane;
  onChangeAccount: (scope: string) => void;
  onChangeTarget: (target: string | undefined) => void;
}

/**
 * Mounts the live app section for a column pane and brings in its native
 * right companion column automatically when the column container is >= 40rem.
 */
export function MultiColumnPaneContent({
  pane,
  onChangeAccount,
  onChangeTarget,
}: MultiColumnPaneContentProps) {
  const { session } = useAuth();
  const ownerDid = session?.did ?? "";
  const controlledActorDid =
    pane.accountScope === "personal" || pane.accountScope === "all"
      ? ownerDid
      : pane.accountScope;

  const paneFeed = useMemo(
    () => parseStoredFeedTarget(pane.target),
    [pane.target],
  );
  const readerTarget = useMemo(
    () => parseStoredReaderTarget(pane.target),
    [pane.target],
  );

  const selectPaneFeed = (nextFeed: SocialFeed) => {
    if (nextFeed.kind === "following") {
      onChangeTarget(undefined);
    } else {
      onChangeTarget(JSON.stringify(nextFeed));
    }
  };

  const withSocialRightFeeds = (
    body: React.ReactNode,
    options?: { bindFeed?: boolean },
  ) => (
    <SocialHomeAccountProvider
      controlledActorDid={controlledActorDid}
      onSelectActor={(did) =>
        onChangeAccount(did === ownerDid ? "personal" : did)
      }
    >
      <SocialPaneFeedProvider feed={paneFeed} selectFeed={selectPaneFeed}>
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {body}
          </div>
          <aside
            aria-label="Social Feed Sidebar"
            className="hidden min-h-0 w-60 shrink-0 overflow-hidden p-3 @[40rem]:flex @[40rem]:flex-col"
          >
            <div
              className={`${floatingSidebarClassName} flex min-h-0 w-full flex-1 flex-col self-stretch overflow-hidden`}
            >
              <h2 className="mb-2 shrink-0 px-2 text-sm font-semibold">Feeds</h2>
              <div className="min-h-0 overflow-y-auto overscroll-contain">
                <Suspense fallback={null}>
                  <SocialFeeds
                    onSelect={
                      options?.bindFeed ? undefined : () => undefined
                    }
                  />
                </Suspense>
              </div>
            </div>
          </aside>
        </div>
      </SocialPaneFeedProvider>
    </SocialHomeAccountProvider>
  );

  const withReaderRightPublications = (feed: "subscribed" | "following") => {
    const activePubId = readerTarget?.kind === "pub" ? readerTarget.pubId : null;
    const activeFolderRkey =
      feed === "subscribed" && readerTarget?.kind === "folder"
        ? readerTarget.folderRkey
        : null;

    const readerBody = activePubId ? (
      <ReadPubPage key={`pub:${activePubId}`} pubId={activePubId} />
    ) : activeFolderRkey ? (
      <ReadPubPage
        key={`folder:${activeFolderRkey}`}
        aggregateFeed={{ kind: "folder", id: activeFolderRkey }}
      />
    ) : (
      <ReadPubPage key={feed} aggregateFeed={{ kind: feed }} />
    );

    return (
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <Suspense fallback={null}>{readerBody}</Suspense>
        </div>
        <MultiColumnPublicationsSidebar
          feed={feed}
          selectedPubId={activePubId}
          selectedFolderRkey={activeFolderRkey}
          onSelectAll={() => onChangeTarget(undefined)}
          onSelectPub={(pubId) =>
            onChangeTarget(JSON.stringify({ kind: "pub", pubId }))
          }
          onSelectFolder={(_folderUri, folderRkey) =>
            onChangeTarget(JSON.stringify({ kind: "folder", folderRkey }))
          }
        />
      </div>
    );
  };

  switch (pane.section) {
    case "social:home":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialTimeline />
        </Suspense>,
        { bindFeed: true },
      );
    case "social:explore":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialExplore />
        </Suspense>,
      );
    case "social:notifications":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialNotifications accountScope={pane.accountScope} />
        </Suspense>,
      );
    case "social:messages":
      return (
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialMessages />
        </Suspense>
      );
    case "social:bookmarks":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialBookmarks />
        </Suspense>,
      );
    case "social:drafts":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialDrafts />
        </Suspense>,
      );
    case "social:lists":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialLists />
        </Suspense>,
      );
    case "social:feeds":
      return withSocialRightFeeds(
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <SocialFeedDirectory />
        </Suspense>,
      );
    case "tools:livePost":
      return (
        <Suspense fallback={<SocialTimelineSkeleton />}>
          <LivePostsWorkspace />
        </Suspense>
      );
    case "saved":
      return (
        <Suspense fallback={null}>
          <SavedLinksBrowser mode="active" />
        </Suspense>
      );
    case "archive":
      return (
        <Suspense fallback={null}>
          <SavedLinksBrowser mode="archived" />
        </Suspense>
      );
    case "reader:subscribed":
      return withReaderRightPublications("subscribed");
    case "reader:following":
      return withReaderRightPublications("following");
    case "tools:articles":
      return (
        <Suspense fallback={null}>
          <ArticlesWorkspace />
        </Suspense>
      );
    case "tools:livestream":
      return (
        <Suspense fallback={null}>
          <LivestreamWorkspace />
        </Suspense>
      );
    case "tools:delegatedAccounts":
      return (
        <Suspense fallback={null}>
          <BrandAccountsWorkspace />
        </Suspense>
      );
    case "tools:contentCalendar":
      return (
        <Suspense fallback={null}>
          <ContentCalendarWorkspace />
        </Suspense>
      );
    case "tools:analytics":
      return (
        <Suspense fallback={null}>
          <AnalyticsWorkspace />
        </Suspense>
      );
    case "media:podcasts":
      return (
        <Suspense fallback={null}>
          <PodcastLibrary key={session?.did} />
        </Suspense>
      );
    case "media:streams":
      return (
        <Suspense fallback={null}>
          <StreamsPage />
        </Suspense>
      );
    case "media:minis":
      return (
        <Suspense fallback={null}>
          <MinisPage />
        </Suspense>
      );
  }
}
