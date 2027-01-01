"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { openInNewTab, tileLinks } from "@dasl/tile-loader/link";
import { tileSize } from "@dasl/tile-loader/size";
import { guardFocus, guardScroll } from "@dasl/tile-loader/guard";
import { ExternalLink, Loader2, RotateCcw, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { fetchWebTileResource, type WebTileMetadata } from "@/lib/webTileClient";
import {
  createAppViewTile,
  WEB_TILE_REFUSED_FEATURES,
  WEB_TILE_SANDBOX,
} from "@/lib/webTileRuntime";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const MIN_TILE_WIDTH = 240;
const MIN_TILE_HEIGHT = 160;
const MAX_TILE_HEIGHT = 720;
const DEFAULT_TILE_HEIGHT = 360;

interface PendingLinkConfirmation {
  url: URL;
  resolve: (opened: boolean) => void;
}

export function initialTileHeight(metadata: WebTileMetadata): number {
  const requested = metadata.sizing?.height ?? DEFAULT_TILE_HEIGHT;
  return Math.max(MIN_TILE_HEIGHT, Math.min(MAX_TILE_HEIGHT, requested));
}

export function SocialWebTileRunner({
  metadata,
  fallbackHref,
  onClose,
}: {
  metadata: WebTileMetadata;
  fallbackHref: string;
  onClose: () => void;
}) {
  const { getOAuthSession } = useAuth();
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const failed = status === "error";
  const [pendingLink, setPendingLink] = useState<PendingLinkConfirmation | null>(null);
  const pendingLinkRef = useRef<PendingLinkConfirmation | null>(null);

  const settlePendingLink = useCallback((opened: boolean) => {
    const current = pendingLinkRef.current;
    pendingLinkRef.current = null;
    setPendingLink(null);
    current?.resolve(opened);
  }, []);

  useEffect(() => {
    if (failed) return;
    const container = hostRef.current;
    const oauth = getOAuthSession();
    if (!container || !oauth) {
      setStatus("error");
      setErrorMessage("Sign in to run this Web Tile.");
      return;
    }

    setStatus("loading");
    setErrorMessage(null);

    let active = true;
    const controller = new AbortController();
    const tile = createAppViewTile(
      metadata,
      (did, cid) => fetchWebTileResource(oauth, did, cid, controller.signal),
      {
        // The loader's "load" event only means its worker is ready.
        onDocumentReady() {
          if (active) setStatus(previous => previous === "error" ? previous : "ready");
        },
        onAssetError() {
          if (!active) return;
          setStatus("error");
          setErrorMessage("A script or stylesheet for this Web Tile could not load.");
        },
      },
    );

    const frame = tile.renderContent(initialTileHeight(metadata), {
      sandbox: WEB_TILE_SANDBOX,
      credentialless: true,
      refuse: WEB_TILE_REFUSED_FEATURES,
    });
    frame.title = metadata.name;
    frame.className = "block w-full border-0 bg-background";

    container.replaceChildren(frame);

    const maxWidth = Math.max(MIN_TILE_WIDTH, Math.floor(container.clientWidth || 640));
    const sizeControl = tileSize(tile, frame, {
      limits: {
        minWidth: MIN_TILE_WIDTH,
        minHeight: MIN_TILE_HEIGHT,
        maxWidth,
        maxHeight: MAX_TILE_HEIGHT,
      },
      column: container,
    });

    const linksControl = tileLinks(tile, {
      frame,
      schemes: ["https:", "http:"],
      open: (url, request) => {
        if (!active || !request.activated) return false;
        if (pendingLinkRef.current) return false;
        return new Promise<boolean>((resolve) => {
          const entry: PendingLinkConfirmation = { url, resolve };
          pendingLinkRef.current = entry;
          setPendingLink(entry);
        });
      },
    });

    const focusGuard = guardFocus(tile, frame);
    const scrollGuard = guardScroll(tile, frame);

    const handleError = (event: Event) => {
      if (active) {
        setStatus("error");
        const reason = "reason" in event ? event.reason : undefined;
        if (reason === "timeout") setErrorMessage("This Web Tile took too long to start.");
        else if (reason === "worker" || reason === "unsupported") {
          setErrorMessage("This browser could not start the tile’s sandbox. Try opening it externally.");
        } else if (reason === "content") setErrorMessage("The tile’s page could not be downloaded.");
        else setErrorMessage("This Web Tile could not start in the sandbox.");
      }
    };
    const handleStopped = () => {
      if (active) {
        setStatus("error");
        setErrorMessage("This Web Tile was stopped for safety.");
      }
    };

    tile.addEventListener("error", handleError);
    tile.addEventListener("stopped", handleStopped);

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const width = Math.max(MIN_TILE_WIDTH, Math.floor(container.clientWidth || 640));
            sizeControl.setLimits({
              minWidth: MIN_TILE_WIDTH,
              minHeight: MIN_TILE_HEIGHT,
              maxWidth: width,
              maxHeight: MAX_TILE_HEIGHT,
            });
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      active = false;
      controller.abort();
      resizeObserver?.disconnect();
      tile.removeEventListener("error", handleError);
      tile.removeEventListener("stopped", handleStopped);
      sizeControl.stop();
      linksControl.stop();
      focusGuard.stop();
      scrollGuard.stop();
      settlePendingLink(false);
      container.replaceChildren();
      void tile.close();
    };
  }, [failed, getOAuthSession, metadata, settlePendingLink]);

  const handleConfirmOpenLink = () => {
    const current = pendingLinkRef.current;
    if (!current) return;
    const opened = openInNewTab(current.url);
    settlePendingLink(opened);
  };

  return (
    <div
      data-testid="web-tile-runner"
      className="overflow-hidden rounded-xl border bg-muted/20"
    >
      <div className="flex items-center gap-1 border-b px-3 py-1.5">
        <p className="min-w-0 flex-1 truncate text-sm font-medium" title={metadata.name}>
          {metadata.name}
        </p>
        <a
          href={fallbackHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open Externally"
          title="Open Externally"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ExternalLink className="size-4" aria-hidden="true" />
        </a>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close Tile"
          title="Close Tile"
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="relative min-h-40 w-full">
        {status === "loading" ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-background/80 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>Starting Sandboxed Tile…</span>
          </div>
        ) : null}

        {status === "error" ? (
          <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-muted-foreground">
              {errorMessage ?? "This Web Tile could not start."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStatus("loading")}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
              <a
                href={fallbackHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span>Open Externally</span>
              </a>
            </div>
          </div>
        ) : null}

        <div
          ref={hostRef}
          className={status === "error" ? "hidden" : "w-full"}
        />
      </div>

      <Dialog
        open={pendingLink !== null}
        onOpenChange={(open) => {
          if (!open) settlePendingLink(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open External Link?</DialogTitle>
            <DialogDescription>
              This Web Tile wants to open an external address in a new tab.
            </DialogDescription>
          </DialogHeader>
          {pendingLink ? (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
              <p className="font-semibold text-foreground">
                {pendingLink.url.hostname}
              </p>
              <p className="break-all font-mono text-[11px] text-muted-foreground">
                {pendingLink.url.href}
              </p>
              {pendingLink.url.protocol === "http:" ? (
                <p className="text-amber-600 dark:text-amber-400">
                  Warning: This link uses unencrypted HTTP.
                </p>
              ) : null}
              {pendingLink.url.username || pendingLink.url.password ? (
                <p className="text-amber-600 dark:text-amber-400">
                  Warning: This link includes embedded credentials.
                </p>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              Cancel
            </DialogClose>
            <Button type="button" onClick={handleConfirmOpenLink}>
              Open Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
