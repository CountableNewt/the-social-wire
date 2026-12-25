"use client";

import { useState } from "react";
import type { AppBskyActorDefs } from "@atproto/api";
import { Button } from "@/components/ui/button";
import { useSocialModerationActions } from "@/hooks/useSocialModerationActions";

/** A muted or blocked profile stays hidden, but the viewer can reverse their own choice here. */
export function SocialWithheldProfile({ profile }: { profile: Pick<AppBskyActorDefs.ProfileViewDetailed, "did" | "viewer"> }) {
  const { run } = useSocialModerationActions();
  const [pending, setPending] = useState(false);
  const { viewer } = profile;
  const blocked = !!viewer?.blocking && !viewer.blockingByList;
  const muted = !!viewer?.muted && !viewer.mutedByList;
  async function reverse() {
    setPending(true);
    await run(blocked ? { kind: "unblockAccount", did: profile.did, blockingUri: viewer?.blocking } : { kind: "unmuteAccount", did: profile.did });
    setPending(false);
  }
  return <div className="flex flex-col items-start gap-3 p-6">
    <p>Profile withheld by your moderation settings.</p>
    {blocked || muted ? <>
      <p className="text-sm text-muted-foreground">{blocked ? "You Blocked This Account." : "You Muted This Account."}</p>
      <Button variant="outline" disabled={pending} onClick={() => { void reverse(); }}>{blocked ? "Unblock Account" : "Unmute Account"}</Button>
    </> : null}
  </div>;
}
