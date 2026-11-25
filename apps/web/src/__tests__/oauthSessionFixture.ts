import type { OAuthSession } from "@atproto/oauth-client-browser";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";

const sessions = new Map<string, OAuthSession>();
/** The real AuthProvider keeps a stable OAuth handle until its grant changes. */
export function grantedOAuthSessionFixture(did: string): OAuthSession {
  let session = sessions.get(did);
  if (!session) {
    session = { did, getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }) } as unknown as OAuthSession;
    sessions.set(did, session);
  }
  return session;
}
