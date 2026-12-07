"use client";

import { Suspense, useEffect } from "react";
import {
  appMobileNavigationPaddingClasses,
  appViewportHeightClasses,
} from "@/components/shared/appViewportStyles";
import { useRouter } from "next/navigation";
import { AccountHeader } from "@/components/Account/AccountHeader";
import { AppSidebar } from "@/components/AppSidebar/AppSidebar";
import { useAuth } from "@/hooks/useAuth";
import {
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar";

export default function MeLayout({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  const router = useRouter();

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
        <AccountHeader />
        <main data-feed-header-shell className="flex min-h-0 flex-1 overflow-hidden">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
