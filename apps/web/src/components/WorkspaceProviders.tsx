"use client";

import type { ReactNode } from "react";
import { PrivateContentMigrationProvider } from "@/contexts/PrivateContentMigrationContext";
import { PublicationSidebarProvider } from "@/contexts/PublicationSidebarContext";
import { ReadRouteProvider } from "@/contexts/ReadRouteContext";

export default function WorkspaceProviders({ children }: { children: ReactNode }) {
  return <PublicationSidebarProvider><ReadRouteProvider><PrivateContentMigrationProvider>{children}</PrivateContentMigrationProvider></ReadRouteProvider></PublicationSidebarProvider>;
}
