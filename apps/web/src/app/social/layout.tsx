"use client";

import { Suspense, useEffect } from "react";
import {
  appMobileNavigationPaddingClasses,
  appViewportHeightClasses,
} from "@/components/shared/appViewportStyles";
import { usePathname, useRouter } from "next/navigation";
import { AppSidebar } from "@/components/AppSidebar/AppSidebar";
import { SocialHomeAccountProvider } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { SocialFeeds } from "@/components/Social/SocialFeeds";
import { appChromePaddingClassName } from "@/components/shared/appChromeStyles";
import { floatingSidebarClassName } from "@/components/shared/floatingSidebarStyles";
import {
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar";

export default function SocialLayout({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const showFeeds = pathname !== "/social/messages" && pathname !== "/topics";

  useEffect(() => {
    if (!isLoading && !session) {
      router.replace("/login");
    }
  }, [isLoading, session, router]);

  if (isLoading) {
    return (
      <div className="flex min-h-[calc(100svh-var(--environment-banner-height,0px))] items-center justify-center">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!session) {
    return null;
  }

  return (
    <SidebarProvider className={`${appViewportHeightClasses} overflow-hidden overscroll-none [--reader-shell-width:80rem]`}>
      <Suspense fallback={null}>
        <AppSidebar
          selectedPubId={null}
          onSelectPub={(pubId) =>
            router.push(`/read/${encodeURIComponent(pubId)}`)
          }
          showPublicationsRail={false}
        />
      </Suspense>
      <SidebarInset className={`flex min-h-0 flex-1 flex-col overflow-hidden ${appMobileNavigationPaddingClasses}`}>
        <Suspense fallback={null}>
          <SocialHomeAccountProvider>
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
              {showFeeds ? <aside aria-label="Social Feed Sidebar" className={`hidden min-h-0 w-72 shrink-0 overflow-hidden ${appChromePaddingClassName} lg:flex lg:flex-col`}>
                <div className={`${floatingSidebarClassName} flex min-h-0 w-full flex-1 flex-col self-stretch overflow-hidden`}>
                  <h2 className="mb-2 shrink-0 px-2 text-sm font-semibold">Feeds</h2>
                  <div className="min-h-0 overflow-y-auto overscroll-contain"><Suspense fallback={null}><SocialFeeds /></Suspense></div>
                </div>
              </aside> : null}
            </div>
          </SocialHomeAccountProvider>
        </Suspense>
      </SidebarInset>
    </SidebarProvider>
  );
}
