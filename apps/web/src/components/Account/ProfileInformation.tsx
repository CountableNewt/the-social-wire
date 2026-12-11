"use client";

import { SocialProfileLabels } from "@/components/Social/SocialProfileLabels";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useBlueskyProfile } from "@/hooks/useBlueskyProfile";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useViewerProfile } from "@/hooks/useViewerProfile";
import { ProfileHeader } from "./ProfileHeader";

function ViewerProfileLabels({ did }: { did: string }) {
  const catalog = useBlueskySocialCatalog();
  const moderation = !catalog.isError && catalog.data?.moderation.userDid === did ? catalog.data.moderation : undefined;
  const socialProfile = useBlueskyProfile(did, moderation);
  if (!moderation || socialProfile.isError || !socialProfile.data) return null;
  return <SocialProfileLabels profile={socialProfile.data} moderation={moderation} />;
}

export function ProfileInformation() {
  const auth = useOptionalAuth();
  const profile = useViewerProfile();
  const labels = auth?.session?.did && profile.data?.did === auth.session.did
    ? <ViewerProfileLabels did={auth.session.did} />
    : null;
  return <ProfileHeader viewer={profile.data} loading={profile.isLoading} labels={labels} onRetry={() => { void profile.refetch(); }} />;
}
