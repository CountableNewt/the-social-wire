"use client";

import { usePathname } from "next/navigation";
import { StreamPlayerProvider } from "@/components/media/StreamPlayerProvider";
import { PostAuthMigrationGate } from "@/components/PostAuthMigrationGate";
import { WorkspaceBoundary } from "@/components/WorkspaceBoundary";
import { PortableAppearanceSync } from "@/components/PortableAppearanceSync";
import { AnalyticsTrafficObserver } from "@/components/AnalyticsTrafficObserver";
import { Suspense, useState } from "react";
import { TabUsageObserver } from "@/components/TabUsageObserver";
import {
  QueryClient,
  type Query,
} from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { ArticleModerationProvider } from "@/contexts/ArticleModerationContext";
import { SocialVerificationProvider } from "@/contexts/SocialVerificationContext";
import { AppViewPreferenceSync } from "@/components/AppViewPreferenceSync";
import { SidebarExpandedKeysSync } from "@/components/SidebarExpandedKeysSync";
import { BrandNotificationSync } from "@/components/BrandNotificationSync";
import { VerificationSync } from "@/components/VerificationSync";
import { SocialTerminologySync } from "@/components/SocialTerminologySync";
import { SocialTerminologyProvider } from "@/hooks/useSocialTerminology";
import { Toaster } from "@/components/shared/Toaster";
import { ToastViewerCleanup } from "@/components/shared/ToastViewerCleanup";
import { AuthProvider } from "@/hooks/useAuth";
import { PodcastPlayerProvider } from "@/components/Podcasts/PodcastPlayerProvider";
import { CompanionOverlay } from "@/components/Companions/CompanionOverlay";
import { AppearanceProvider } from "@/hooks/useAppearance";
import { createIndexedDbQueryPersister } from "@/lib/indexedDbQueryPersister";
import type { PublicationSidebarProjection } from "@/lib/publicationProjectionClient";
import { shouldPersistSidebarProjection } from "@/lib/sidebarProjectionPersist";
import { shouldPersistSocialQuery, prepareSocialQueryPersistence, restoreSocialQueryData } from "@/lib/socialQueryPersist";
import { prepareEntriesQueryPersistence, shouldPersistEntriesQuery } from "@/lib/entriesQueryPersist";
import { joinSocialCatalogs, splitSocialCatalogs } from "@/lib/socialCatalogPersist";
import { SocialViewerCacheCleanup } from "@/components/Social/SocialViewerCacheCleanup";

/** IndexedDB key for dehydrated React Query cache (sidebar + bounded entry lists). */
const QUERY_PERSIST_KEY = "the-social-wire.react-query.v2";

/** Drop persisted payload older than this (ms). */
const QUERY_PERSIST_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function shouldPersistSidebarProjectionQuery(query: Query): boolean {
  const key = query.queryKey;
  if (!Array.isArray(key) || key[0] !== "publicationSidebarProjection") return false;
  const data = query.state.data as PublicationSidebarProjection | undefined;
  return shouldPersistSidebarProjection(data);
}

function shouldDehydrateQuery(query: Query): boolean {
  return (
    shouldPersistEntriesQuery(query) ||
    shouldPersistSocialQuery(query) ||
    shouldPersistSidebarProjectionQuery(query)
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            retry: 1,
          },
        },
      })
  );

  const [persister] = useState(() =>
    createIndexedDbQueryPersister({
      dbName: "the-social-wire-cache",
      storeName: "react-query",
      key: QUERY_PERSIST_KEY,
      /** Entry streams: throttle persist writes. */
      throttleTime: 2000,
      prepareClient: client => prepareEntriesQueryPersistence(prepareSocialQueryPersistence(client)),
      /** Moderation catalogs can reach megabytes; rewrite them only when they change. */
      separateRecord: { key: `${QUERY_PERSIST_KEY}.social-catalogs`, split: splitSocialCatalogs, join: joinSocialCatalogs },
    })
  );

  return (
    <AppearanceProvider publicPage={pathname === "/" || pathname === "/login"}>
      <Toaster />
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: QUERY_PERSIST_MAX_AGE_MS,
          hydrateOptions: { defaultOptions: { deserializeData: restoreSocialQueryData } },
          dehydrateOptions: {
            shouldDehydrateQuery,
          },
        }}
      >
        <AuthProvider>
          <SocialTerminologyProvider>
            <StreamPlayerProvider>
              <SocialViewerCacheCleanup />
              <ToastViewerCleanup />
              <PostAuthMigrationGate publicContent={children}>
                <AnalyticsTrafficObserver />
                <Suspense fallback={null}><TabUsageObserver /></Suspense>
                <PortableAppearanceSync />
                <SocialTerminologySync />
                <VerificationSync />
                <BrandNotificationSync />
                <SidebarExpandedKeysSync />
                <AppViewPreferenceSync />
                <PodcastPlayerProvider><ArticleModerationProvider><SocialVerificationProvider><WorkspaceBoundary>{children}</WorkspaceBoundary><CompanionOverlay /></SocialVerificationProvider></ArticleModerationProvider></PodcastPlayerProvider>
              </PostAuthMigrationGate>
            </StreamPlayerProvider>
          </SocialTerminologyProvider>
        </AuthProvider>
      </PersistQueryClientProvider>
    </AppearanceProvider>
  );
}
