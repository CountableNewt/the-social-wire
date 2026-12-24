"use client";

import { Switch } from "@/components/ui/switch";
import { useSavedFeedPosts } from "@/hooks/useSavedFeedPosts";

export function FollowingSettings() {
  const { savedFeedPosts, setSavedFeedPosts, pending } = useSavedFeedPosts();
  return (
    <section className="px-4 pt-4">
      <h2 className="text-sm font-bold">Following</h2>
      <div className="flex min-h-12 items-center justify-between gap-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Saved Feed Posts</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            Mix posts from your saved feeds into Following.
          </p>
          {pending && <p role="status" className="text-xs text-muted-foreground">Saved on this device. Account sync pending.</p>}
        </div>
        <Switch className="shrink-0" checked={savedFeedPosts} onCheckedChange={setSavedFeedPosts} aria-label="Saved Feed Posts" />
      </div>
    </section>
  );
}
