"use client";

import type { ReactNode } from "react";
import { KeyboardShortcutsProvider } from "@/contexts/KeyboardShortcutsContext";
import { MultiColumnLayoutProvider } from "@/contexts/MultiColumnLayoutContext";
import { PrivateContentMigrationProvider } from "@/contexts/PrivateContentMigrationContext";
import { PublicationSidebarProvider } from "@/contexts/PublicationSidebarContext";
import { ReadRouteProvider } from "@/contexts/ReadRouteContext";

export default function WorkspaceProviders({ children }: { children: ReactNode }) {
  return (
    <PublicationSidebarProvider>
      <ReadRouteProvider>
        <PrivateContentMigrationProvider>
          <KeyboardShortcutsProvider>
            <MultiColumnLayoutProvider>{children}</MultiColumnLayoutProvider>
          </KeyboardShortcutsProvider>
        </PrivateContentMigrationProvider>
      </ReadRouteProvider>
    </PublicationSidebarProvider>
  );
}
