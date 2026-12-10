import type { OAuthSession } from "@atproto/oauth-client-browser";
import { listBrandAccounts, restoreBrandAccount } from "./brandAccounts/brandAccountSessions";

export type ThreadActor = { session: OAuthSession; assertCurrentAccount: () => void };

export function createThreadActorResolver(ownerDid: string, getOwnerSession: () => OAuthSession | undefined | null, assertOwnerCurrent: () => void) {
  const ownerSession = getOwnerSession();
  return async (did: string): Promise<ThreadActor> => {
    const assertCurrentAccount = () => {
      assertOwnerCurrent();
      if (ownerSession?.did !== ownerDid || getOwnerSession() !== ownerSession || (did !== ownerDid && !listBrandAccounts(ownerDid).includes(did))) {
        throw new Error("The Posting Account Changed. Review This Thread Before Retrying.");
      }
    };
    assertCurrentAccount();
    const session = did === ownerDid ? ownerSession : await restoreBrandAccount(ownerDid, did);
    assertCurrentAccount();
    if (session?.did !== did) throw new Error("The Posting Account Does Not Match.");
    return { session, assertCurrentAccount };
  };
}
