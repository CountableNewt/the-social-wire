"use client";

import type { AppBskyActorDefs, ModerationOpts } from "@atproto/api";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";
import { useSocialModerationMenu } from "./useSocialModerationMenu";

export function SocialAccountMenu({ account, moderation }: { account: Pick<AppBskyActorDefs.ProfileView, "did" | "handle" | "viewer">; moderation: ModerationOpts }) {
  const { items, dialogs } = useSocialModerationMenu({ account, moderation });
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`https://bsky.app/profile/${account.did}`);
      toast.success("Profile Link Copied", { id: "copy-profile-link" });
    } catch {
      toast.error("Unable to Copy the Profile Link", { id: "copy-profile-link", description: "Please try again." });
    }
  }
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="More Account Actions" render={<Button variant="outline" size="icon" />}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-max min-w-44">
        <DropdownMenuItem onClick={() => { void copyLink(); }}>Copy Profile Link</DropdownMenuItem>
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
    {dialogs}
  </>;
}
