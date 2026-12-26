"use client";

import { type ReactNode, useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { BulkReadDialog } from "./BulkReadDialog";
import { useCachedBulkReadActions } from "@/hooks/useCachedBulkReadActions";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import type { GatewayMarkAllReadScope } from "@/lib/publicationProjectionClient";

type SidebarDestructiveAction = {
  label: string;
  confirmationTitle: string;
  confirmationDescription: ReactNode;
  onConfirm: () => void;
  pending?: boolean;
};

type SidebarMenuAction = {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
};

type SidebarReadBulkMenuWrapProps = {
  publications: DiscoveredPublication[];
  scopeName: string;
  gatewayScopes?: GatewayMarkAllReadScope[];
  children: ReactNode;
  menuActions?: SidebarMenuAction[];
  destructiveAction?: SidebarDestructiveAction;
};

export function SidebarReadBulkMenuWrap({
  publications,
  scopeName,
  gatewayScopes,
  children,
  menuActions,
  destructiveAction,
}: SidebarReadBulkMenuWrapProps) {
  const actions = useCachedBulkReadActions(publications, { gatewayScopes });
  const [action, setAction] = useState<"read" | "unread" | null>(null);
  const [destructiveOpen, setDestructiveOpen] = useState(false);

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger className="flex min-w-0 w-full outline-none">
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-[11rem]">
          <ContextMenuItem disabled={actions.bulkDisabled} className="gap-2" onClick={() => setAction("read")}>
            Mark All As Read
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={actions.bulkDisabled} className="gap-2" onClick={() => setAction("unread")}>
            Mark All As Unread
          </ContextMenuItem>
          {menuActions?.length ? (
            <>
              <ContextMenuSeparator />
              {menuActions.map((action) => (
                <ContextMenuItem
                  key={action.label}
                  disabled={action.disabled}
                  className="gap-2"
                  onClick={action.onSelect}
                >
                  {action.label}
                </ContextMenuItem>
              ))}
            </>
          ) : null}
          {destructiveAction ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                disabled={destructiveAction.pending}
                className="gap-2"
                onClick={() => setDestructiveOpen(true)}
              >
                {destructiveAction.label}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
      {action && (
        <BulkReadDialog action={action} scopeName={scopeName} actions={actions} onClose={() => setAction(null)} />
      )}
      {destructiveAction ? (
        <Dialog open={destructiveOpen} onOpenChange={setDestructiveOpen}>
          <DialogContent showCloseButton>
            <DialogHeader>
              <DialogTitle>{destructiveAction.confirmationTitle}</DialogTitle>
              <DialogDescription>
                {destructiveAction.confirmationDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={destructiveAction.pending}
                onClick={() => setDestructiveOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={destructiveAction.pending}
                onClick={() => {
                  destructiveAction.onConfirm();
                  setDestructiveOpen(false);
                }}
              >
                {destructiveAction.label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
