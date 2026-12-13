"use client";

import { Suspense, useEffect } from "react";
import { useRouter } from "next/navigation";
import { appMobileNavigationPaddingClasses, appViewportHeightClasses } from "@/components/shared/appViewportStyles";
import { AppSidebar } from "@/components/AppSidebar/AppSidebar";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useAuth } from "@/hooks/useAuth";

/** Authenticated chrome with the shared sidebar, like Read Later. */
export default function PodcastsLayout({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!isLoading && !session) router.replace("/login"); }, [isLoading, session, router]);
  if (isLoading) {
    return <div className="flex min-h-[calc(100svh-var(--environment-banner-height,0px))] items-center justify-center">
      <div role="status" aria-label="Loading" className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>;
  }
  if (!session) return null;
  return <SidebarProvider className={`${appViewportHeightClasses} overflow-hidden overscroll-none`}>
    <Suspense fallback={null}>
      <AppSidebar selectedPubId={null} showPublicationsRail={false} onSelectPub={pubId => router.push(`/read/${encodeURIComponent(pubId)}`)} />
    </Suspense>
    <SidebarInset className={`flex min-h-0 flex-1 flex-col overflow-hidden ${appMobileNavigationPaddingClasses}`}>
      <FeedHeader title="Podcasts" />
      {/* Each pane scrolls independently. Keep fixed pane controls below the header. */}
      <main className="@container/podcasts flex min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
    </SidebarInset>
  </SidebarProvider>;
}
