"use client";

import type { ReactNode } from "react";
import { PublicationSidebarProvider } from "@/contexts/PublicationSidebarContext";
import { ReadRouteProvider } from "@/contexts/ReadRouteContext";

export default function WorkspaceProviders({ children }: { children: ReactNode }) {
  return <PublicationSidebarProvider><ReadRouteProvider>{children}</ReadRouteProvider></PublicationSidebarProvider>;
}
