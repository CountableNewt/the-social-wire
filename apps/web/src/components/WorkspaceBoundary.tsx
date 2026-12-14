"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";

const WorkspaceProviders = dynamic(() => import("./WorkspaceProviders"));
const workspaceSections = new Set([
  "analytics", "archive", "articles", "brand-accounts", "content-calendar", "live-post",
  "livestream", "media", "me", "podcasts", "read", "saved", "social", "topics",
]);

export function isWorkspacePath(pathname: string | null) {
  const section = pathname?.split("/")[1] ?? "";
  return workspaceSections.has(section);
}

/** Keep one sidebar bootstrap and read-state session across signed-in navigation. */
export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { session, isLoading } = useAuth();
  if (!isWorkspacePath(pathname) || !session || isLoading) {
    return children;
  }
  return <WorkspaceProviders key={session.did}>{children}</WorkspaceProviders>;
}
