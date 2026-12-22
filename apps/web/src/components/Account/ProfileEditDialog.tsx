"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useViewerProfile, VIEWER_PROFILE_QUERY_KEY } from "@/hooks/useViewerProfile";
import { ProfileEditorDialog } from "./ProfileEditorDialog";

export function ProfileEditDialog() {
  const { session } = useAuth();
  return <ProfileEditForm key={session?.did ?? ""} />;
}

function ProfileEditForm() {
  const { session, getOAuthSession } = useAuth();
  const profile = useViewerProfile();
  const client = useQueryClient();
  const [saved, setSaved] = useState(false);

  return <div className="space-y-2">
    <ProfileEditorDialog
      did={session?.did}
      getOAuthSession={getOAuthSession}
      currentAvatarUrl={profile.data?.avatar}
      currentBannerUrl={profile.data?.banner}
      onOpenChange={open => { if (open) setSaved(false); }}
      onSaved={async ({ displayName, description, avatar, banner, avatarUrl, bannerUrl, assertCurrent }) => {
        const did = session?.did;
        if (!did) return;
        await client.cancelQueries({ queryKey: VIEWER_PROFILE_QUERY_KEY(did), exact: true });
        assertCurrent();
        // Keep freshly saved text visible while AppView catches up to the PDS write.
        client.setQueryData(VIEWER_PROFILE_QUERY_KEY(did), {
          ...profile.data,
          did,
          displayName,
          description,
          ...(avatar !== undefined ? { avatar: avatarUrl } : {}),
          ...(banner !== undefined ? { banner: bannerUrl } : {}),
        });
        void client.invalidateQueries({ queryKey: ["blueskySocial", did] });
        void client.invalidateQueries({ queryKey: VIEWER_PROFILE_QUERY_KEY(did), refetchType: "none" });
        setSaved(true);
      }}
    />
    {saved ? <p role="status" className="text-xs text-muted-foreground">Profile Saved.</p> : null}
  </div>;
}
