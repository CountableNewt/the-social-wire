import type { OAuthSession } from "@atproto/oauth-client-browser";
import { FORGE_STAR_SCOPES } from "@/lib/atprotoOAuthScopes";
import { getOAuthClient, getStoredOAuthDid, redirectWithOptionalSkyreaderScope } from "@/lib/auth";
import { assertCurrentOAuthSession } from "@/lib/oauthSessionUpdates";
import { clearProgressiveOAuthIntent, PROGRESSIVE_OAUTH_STATE_PREFIX, safePermissionReturnPath, saveProgressiveOAuthIntent } from "@/lib/progressiveOAuthIntent";
import { additiveOAuthPermissionScope, coversOAuthScope } from "@/lib/progressiveOAuthScopes";

/** Consent only on an explicit action. Never replay a public write after redirect. */
export async function authorizeForgeStar(oauth: OAuthSession, collection: keyof typeof FORGE_STAR_SCOPES, action: "create" | "delete") {
  const { scope: granted } = await oauth.getTokenInfo(false);
  assertCurrentOAuthSession(oauth);
  if (!granted) throw new Error("Cannot verify existing permissions.");
  if (coversOAuthScope(granted, `repo:${collection}?action=${action}`)) return true;
  const client = await getOAuthClient();
  assertCurrentOAuthSession(oauth);
  if (getStoredOAuthDid() !== oauth.did) throw new Error("Your account changed.");
  const scope = additiveOAuthPermissionScope(granted, [FORGE_STAR_SCOPES[collection]], {
    declaredScopes: client.clientMetadata.scope,
    viewerDid: oauth.did,
  });
  const nonce = crypto.randomUUID();
  const { pathname, search, hash } = window.location;
  saveProgressiveOAuthIntent({ nonce, did: oauth.did, scope, createdAt: Date.now(), returnPath: safePermissionReturnPath(pathname + search + hash) });
  try {
    await redirectWithOptionalSkyreaderScope(client, oauth.did, scope, PROGRESSIVE_OAUTH_STATE_PREFIX + nonce);
    return false;
  } catch (error) {
    clearProgressiveOAuthIntent(nonce);
    throw error;
  }
}
