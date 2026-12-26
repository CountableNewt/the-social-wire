"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { SCOPE_RECOVERY_MESSAGE, isMissingOAuthScope, rememberOAuthReturnPath } from "@/lib/oauthScopeRecovery";
import { performSocialModerationAction, type SocialModerationAction } from "@/lib/socialAccountModerationClient";
import { rememberViewerState, viewerStateChange } from "@/lib/socialViewerStateCache";
import { toast } from "@/lib/toast";

const FAILURE_TITLES: Record<SocialModerationAction["kind"], string> = {
  muteAccount: "Could Not Mute Account",
  unmuteAccount: "Could Not Unmute Account",
  blockAccount: "Could Not Block Account",
  unblockAccount: "Could Not Unblock Account",
  muteThread: "Could Not Mute Thread",
  unmuteThread: "Could Not Unmute Thread",
  report: "Could Not Send Report",
};

const SUCCESS_TITLES: Record<SocialModerationAction["kind"], string> = {
  muteAccount: "Account Muted",
  unmuteAccount: "Account Unmuted",
  blockAccount: "Account Blocked",
  unblockAccount: "Account Unblocked",
  muteThread: "Thread Muted",
  unmuteThread: "Thread Unmuted",
  report: "Report Sent to Bluesky Moderation",
};

/** Mutes and blocks belong to the account whose feed is open, which may be a delegated account. */
export function useSocialModerationActions(actor?: SocialActorScope) {
  const { session, getOAuthSession, signIn } = useAuth();
  const cache = useQueryClient();
  const delegated = !!actor?.isDelegated;
  const viewerDid = delegated ? actor.actorDid : session?.did ?? "";

  function currentSession() {
    actor?.assertCurrentActor?.();
    const oauth = delegated ? actor.getOAuthSession() : getOAuthSession();
    if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
    if (oauth.did !== viewerDid) throw new Error("Your account changed. Please reload this page.");
    return oauth;
  }

  async function perform(action: SocialModerationAction) {
    const oauth = currentSession();
    const { blockingUri } = await performSocialModerationAction(oauth, action);
    const change = viewerStateChange(action, blockingUri);
    if (change) rememberViewerState(cache, oauth.did, change);
    // Lists reload when next opened; loaded rows already carry the new state.
    void cache.invalidateQueries({ queryKey: ["blueskySocial", oauth.did, "moderatedAccounts"], refetchType: "none" });
  }

  /** Runs outside a dialog. The affected card may unmount, so feedback uses toasts. */
  async function run(action: SocialModerationAction): Promise<boolean> {
    const id = "social-moderation-action";
    toast.close(id);
    try {
      await perform(action);
      const undo = undoAction(action);
      toast.success(SUCCESS_TITLES[action.kind], { id, action: undo ? { label: "Undo", onClick: () => { void run(undo); } } : undefined });
      return true;
    } catch (error) {
      const reauthorize = isPermissionError(error) && !delegated;
      toast.error(FAILURE_TITLES[action.kind], {
        id,
        description: moderationActionError(error),
        action: reauthorize ? { label: "Log In Again", onClick: () => { rememberOAuthReturnPath(); signIn(viewerDid).catch(() => { toast.error("Login Could Not Be Opened", { id, description: "Please try again." }); }); } } : undefined,
      });
      return false;
    }
  }

  return { viewerDid, run, perform };
}

function undoAction(action: SocialModerationAction): SocialModerationAction | undefined {
  switch (action.kind) {
    case "muteAccount": return { kind: "unmuteAccount", did: action.did };
    case "unmuteAccount": return { kind: "muteAccount", did: action.did };
    case "muteThread": return { kind: "unmuteThread", rootUri: action.rootUri };
    case "unmuteThread": return { kind: "muteThread", rootUri: action.rootUri };
    default: return undefined;
  }
}

function isPermissionError(error: unknown): boolean {
  return isMissingOAuthScope(error) || (error instanceof Error && error.message === SCOPE_RECOVERY_MESSAGE);
}

export function moderationActionError(error: unknown): string {
  if (isPermissionError(error)) return "Your sign-in does not include this permission yet. Log in again to approve it.";
  if (error instanceof Error && /^(Your account changed|The Acting Account Changed|Select a valid|Report details must|The block record does not|This ATProto network has no)/.test(error.message)) return error.message;
  return "Please try again.";
}
