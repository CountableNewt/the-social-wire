"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher tile preview formats. */

import { useState } from "react";
import { Boxes, ExternalLink, Loader2, Play, RefreshCw, Search } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { SocialWebTileRunner } from "@/components/Social/SocialWebTileRunner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useWebTile } from "@/hooks/useWebTile";
import { useWebTileDirectory } from "@/hooks/useWebTileDirectory";
import type { WebTileDirectoryItem } from "@/lib/webTileClient";

const MINI_CATEGORIES = [
  { id: "", label: "All" },
  { id: "games", label: "Games" },
  { id: "tools", label: "Tools" },
  { id: "art", label: "Art" },
  { id: "music", label: "Music" },
  { id: "social", label: "Social" },
] as const;

function MiniLauncher({ item }: { item: WebTileDirectoryItem }) {
  const [running, setRunning] = useState(false);
  const resolved = useWebTile(running ? { uri: item.uri } : null);

  return (
    <Dialog open={running} onOpenChange={setRunning}>
      <DialogTrigger render={<Button type="button" size="sm" className="h-8 gap-1.5 text-xs" />}>
        <Play className="size-3.5" aria-hidden="true" />
        <span>Run Tile</span>
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-1.5rem)] min-w-0 grid-cols-1 gap-0 overflow-y-auto bg-background p-0 [&_iframe]:max-h-[calc(100dvh-5rem)] sm:max-w-[min(56rem,calc(100vw-2rem))]"
      >
        <DialogTitle className="sr-only">{item.name}</DialogTitle>
        {!running ? null : resolved.data ? (
          <SocialWebTileRunner
            metadata={resolved.data}
            fallbackHref={item.fallbackUrl}
            onClose={() => setRunning(false)}
          />
        ) : (
          <div className="flex flex-col gap-3 rounded-xl border bg-muted/20 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-semibold">{item.name}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => setRunning(false)}>
                Close Tile
              </Button>
            </div>
            {resolved.isError || (resolved.isSuccess && !resolved.data) ? (
              <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
                <p>This Mini could not be loaded right now.</p>
                <a
                  href={item.fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  <span>Open Externally</span>
                </a>
              </div>
            ) : (
              <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Loading Web Tile…</span>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MiniDirectoryCard({ item }: { item: WebTileDirectoryItem }) {
  const authorLabel = item.authorHandle || item.handle;

  return (
    <article
      data-testid="mini-directory-card"
      className="flex flex-col overflow-hidden rounded-xl border bg-card"
    >
      {item.screenshotUrl ? (
        <div className="relative h-44 w-full bg-muted">
          <img
            src={item.screenshotUrl}
            alt={item.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover"
          />
        </div>
      ) : null}

      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="flex items-start gap-2.5">
          {item.iconUrl ? (
            <img
              src={item.iconUrl}
              alt=""
              width={36}
              height={36}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="size-9 shrink-0 rounded-lg border object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground"
            >
              <Boxes className="size-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold">{item.name}</h3>
            {authorLabel ? (
              <p className="truncate text-xs text-muted-foreground">@{authorLabel}</p>
            ) : null}
          </div>
        </div>

        {item.description ? (
          <p className="line-clamp-3 text-sm text-muted-foreground">{item.description}</p>
        ) : null}

        {item.categories?.length ? (
          <div className="flex flex-wrap gap-1">
            {item.categories.slice(0, 3).map((cat) => (
              <span
                key={cat}
                className="rounded-full border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                {cat}
              </span>
            ))}
          </div>
        ) : null}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          <MiniLauncher item={item} />
          <a
            href={item.fallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span>Open Externally</span>
          </a>
        </div>
      </div>
    </article>
  );
}

export function MinisDirectory() {
  const { session } = useAuth();
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");

  const directory = useWebTileDirectory({ q: query, category });
  const tiles = directory.data?.pages.flatMap((page) => page.tiles) ?? [];

  const handleSubmitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = searchDraft.trim();
    setQuery(trimmed);
    if (trimmed) setCategory("");
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FeedHeader title="Minis" subtitle="Media">
        <Button
          aria-label="Refresh Minis"
          variant="ghost"
          size="icon"
          disabled={directory.isFetching}
          onClick={() => void directory.refetch()}
        >
          <RefreshCw aria-hidden="true" />
        </Button>
      </FeedHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-3 sm:p-4">
          <div className="flex flex-col gap-3">
            <form onSubmit={handleSubmitSearch} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  value={searchDraft}
                  onChange={(event) => setSearchDraft(event.target.value)}
                  placeholder="Search Web Tiles on appmosphe.re…"
                  aria-label="Search Minis"
                  className="pl-9"
                />
              </div>
              <Button type="submit" variant="secondary" size="sm">
                Search
              </Button>
              {query ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchDraft("");
                    setQuery("");
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </form>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Categories">
              {MINI_CATEGORIES.map((item) => {
                const active = !query && category === item.id;
                return (
                  <Button
                    key={item.id || "all"}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    className="h-7 rounded-full px-3 text-xs"
                    onClick={() => {
                      setQuery("");
                      setSearchDraft("");
                      setCategory(item.id);
                    }}
                  >
                    {item.label}
                  </Button>
                );
              })}
            </div>
          </div>

          {!session ? (
            <p className="text-sm text-muted-foreground">Sign in to browse and run Minis.</p>
          ) : null}

          {session && directory.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading Minis…
            </p>
          ) : null}

          {session && directory.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn’t load Minis from the Web Tiles index. Try Refresh Minis.
            </p>
          ) : null}

          {session && directory.isSuccess && tiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">No Minis matched this filter.</p>
          ) : null}

          {tiles.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {tiles.map((tile) => (
                <MiniDirectoryCard key={tile.uri} item={tile} />
              ))}
            </div>
          ) : null}

          {directory.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={directory.isFetchingNextPage}
                onClick={() => void directory.fetchNextPage()}
              >
                {directory.isFetchingNextPage ? "Loading More…" : "Load More"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
