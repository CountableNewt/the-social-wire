"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useViewerProfile, VIEWER_PROFILE_QUERY_KEY } from "@/hooks/useViewerProfile";
import { toast } from "@/lib/toast";
import { ProfileEditorDialog } from "./ProfileEditorDialog";

export function ProfileEditDialog() {
  const { session } = useAuth();
  return <ProfileEditForm key={session?.did ?? ""} />;
}

function ProfileEditForm() {
  const { session, getOAuthSession } = useAuth();
  const profile = useViewerProfile();
  const client = useQueryClient();

  return <ProfileEditorDialog
    did={session?.did}
    getOAuthSession={getOAuthSession}
    currentAvatarUrl={profile.data?.avatar}
    currentBannerUrl={profile.data?.banner}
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
      toast.success("Profile Saved");
    }}
  />;
}
