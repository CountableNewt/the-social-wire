"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";

const WorkspaceProviders = dynamic(() => import("./WorkspaceProviders"));
const workspaceSections = new Set([
  "analytics", "archive", "articles", "brand-accounts", "content-calendar", "live-post",
  "livestream", "me", "read", "saved", "social",
]);

/** Keep one sidebar bootstrap and read-state session across signed-in navigation. */
export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const section = usePathname()?.split("/")[1] ?? "";
  const { session, isLoading } = useAuth();
  if (!workspaceSections.has(section) || (section === "brand-accounts" && !brandAccountsEnabled()) || !session || isLoading) {
    return children;
  }
  return <WorkspaceProviders key={session.did}>{children}</WorkspaceProviders>;
}
