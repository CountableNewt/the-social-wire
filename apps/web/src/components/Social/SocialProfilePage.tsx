"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { moderateProfile } from "@atproto/api";
import { ArrowLeft } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { SocialLabelListProvider } from "@/components/Account/SocialLabelList";
import { ProfileHeader } from "@/components/Account/ProfileHeader";
import { ProfileContent } from "@/components/Account/ProfileContent";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useBlueskyProfile } from "@/hooks/useBlueskyProfile";
import { isSocialProfileActor } from "@/lib/socialProfileNavigation";
import { safeSocialPostReturnPath } from "@/lib/socialPostNavigation";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { SocialAccountMenu } from "./SocialAccountMenu";
import { SocialFollowButton } from "./SocialFollowButton";
import { SocialProfileLabelerSettings } from "./SocialProfileLabelerSettings";
import { SocialProfileLabels } from "./SocialProfileLabels";
import { SocialWithheldProfile } from "./SocialWithheldProfile";

export function SocialProfilePage() {
  const { session } = useAuth();
  const params = useSearchParams();
  return <SocialLabelListProvider key={`${session?.did}:${params?.get("actor")}`}>
    <ProfileViewer actor={params?.get("actor")} returnTo={params?.get("returnTo")} />
  </SocialLabelListProvider>;
}

function ProfileViewer({ actor, returnTo }: { actor?: string | null; returnTo?: string | null }) {
  const router = useRouter();
  const { session } = useAuth();
  const catalog = useBlueskySocialCatalog();
  const moderation = !catalog.isError && catalog.data?.moderation.userDid === session?.did ? catalog.data?.moderation : undefined;
  const profile = useBlueskyProfile(actor, moderation);
  const value = !profile.isError && moderation ? profile.data : undefined;
  const isLabeler = !!value?.associated?.labeler || !!moderation?.prefs.labelers.some(service => service.did === value?.did);
  const decision = value && moderation ? moderateProfile(value, moderation) : undefined;
  const list = decision?.ui("profileList");
  const content = decision?.ui("contentView");
  const withheld = [list, content].some(ui => ui?.filter || ui?.blur || ui?.noOverride);
  const identity = decision?.ui("displayName");
  const avatar = decision?.ui("avatar");
  const media = decision?.ui("contentMedia");
  const blocked = (ui: typeof avatar) => !!ui && (ui.filter || ui.blur || ui.noOverride);
  const error = catalog.isError ? socialErrorMessage(catalog.error) : profile.isError ? socialErrorMessage(profile.error) : undefined;
  const retry = () => { if (catalog.isError) void catalog.refetch(); else void profile.refetch(); };
  const origin = safeSocialPostReturnPath(returnTo);
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <FeedHeader title="Profile" leading={<Button variant="ghost" size="icon" aria-label="Back" title="Back" onClick={() => router.replace(origin.startsWith("/social/profile") ? "/social" : origin)}><ArrowLeft aria-hidden="true" /></Button>} />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
      {!isSocialProfileActor(actor) ? <p role="alert" className="p-6">This profile link is invalid.</p> : error ? <div role="alert" className="flex flex-col items-start gap-3 p-6"><p>{error}</p><Button variant="outline" onClick={retry}>Retry</Button></div> : !moderation || profile.isPending ? <p role="status" className="p-6">Loading profile…</p> : withheld && value ? <SocialWithheldProfile profile={value} /> : value ? <>
        <ProfileHeader isLabeler={isLabeler} viewer={{ ...value, displayName: blocked(identity) ? "Account" : value.displayName, pronouns: blocked(identity) ? undefined : value.pronouns, handle: blocked(identity) ? undefined : value.handle, description: blocked(identity) ? undefined : value.description, avatar: blocked(avatar) ? undefined : value.avatar, banner: blocked(media) ? undefined : value.banner }} onRetry={retry} labels={<SocialProfileLabels profile={value} moderation={moderation} />} showLinks={!blocked(identity) && !blocked(media)} actions={value.did !== session?.did ? <>
          <SocialFollowButton actor={{ did: value.did, handle: blocked(identity) ? "" : value.handle, viewer: value.viewer }} moderation={moderation} variant="default" />
          <SocialAccountMenu account={{ did: value.did, handle: blocked(identity) ? "" : value.handle, viewer: value.viewer }} moderation={moderation} />
        </> : undefined} />
        <ProfileContent key={value.did} labelSettings={isLabeler && !blocked(identity) && !blocked(media) ? <SocialProfileLabelerSettings did={value.did} /> : undefined} actor={value.did} own={value.did === session?.did} />
      </> : <p className="p-6">This profile is unavailable.</p>}
    </div>
  </div>;
}
