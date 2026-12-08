import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { OAuthClient, type OAuthSession } from "@atproto/oauth-client-browser";
import { getOAuthClientForScopes, getSession, getStoredOAuthDid, localLoopbackCanonicalHref, redirectWithOptionalSkyreaderScope, resolveSignInGrant } from "@/lib/auth";
import { observeOAuthScopeErrors } from "@/lib/oauthScopeRecovery";
import { BRAND_ACCOUNT_OAUTH_SCOPES } from "./brandAccountScopes";
import { assertBrandAccountAvailable, BRAND_LINK_STATE_PREFIX, cancelBrandLinkIntent, createBrandLinkIntent, listBrandAccounts as storedBrandAccounts, removeBrandAccount } from "./brandAccountStorage";
export { onBrandAccountsChanged } from "./brandAccountStorage";
export function listBrandAccounts(ownerDid: string): string[] { return brandAccountsEnabled() ? storedBrandAccounts(ownerDid) : []; }
function requireOwner(ownerDid: string): void { if (!brandAccountsEnabled()) throw new Error("Delegated Accounts Are Not Available In This Environment."); if (getStoredOAuthDid() !== ownerDid) throw new Error("Your Personal Account Changed. Reopen Delegated Accounts."); }
async function requireOwnerSession(ownerDid: string): Promise<void> {
  requireOwner(ownerDid);
  const ownerSession = await getSession();
  requireOwner(ownerDid);
  if (!ownerSession || ownerSession.did !== ownerDid) throw new Error("Your Personal Account Changed. Reopen Delegated Accounts.");
}
export async function restoreBrandAccount(ownerDid: string, brandDid: string): Promise<OAuthSession> {
  requireOwner(ownerDid);
  if (brandDid === ownerDid || !listBrandAccounts(ownerDid).includes(brandDid)) throw new Error("This Delegated Account Is Not Linked To Your Personal Account.");
  await requireOwnerSession(ownerDid);
  const client = await getOAuthClientForScopes(BRAND_ACCOUNT_OAUTH_SCOPES); requireOwner(ownerDid);
  // BrowserOAuthClient.restore changes the global active-account hint. The public
  // core method restores the same SDK-managed DID session without switching it.
  const session = await OAuthClient.prototype.restore.call(client, brandDid);
  requireOwner(ownerDid);
  if (session.did !== brandDid || !listBrandAccounts(ownerDid).includes(brandDid)) throw new Error("This Delegated Account Changed Or Was Unlinked.");
  return observeOAuthScopeErrors(session);
}
export async function linkBrandAccount(ownerDid: string, handle: string): Promise<void> {
  requireOwner(ownerDid); if (!handle.trim() || handle.trim() === ownerDid) throw new Error("Enter A Different Delegated Account Handle Or DID.");
  await requireOwnerSession(ownerDid);
  const canonical = localLoopbackCanonicalHref(window.location.href);
  if (canonical) { window.location.replace(canonical); return; }
  const client = await getOAuthClientForScopes(BRAND_ACCOUNT_OAUTH_SCOPES); requireOwner(ownerDid);
  const { did, scope } = await resolveSignInGrant(client, handle.trim());
  requireOwner(ownerDid);
  assertBrandAccountAvailable(ownerDid, did);
  const intent = createBrandLinkIntent(ownerDid, client.clientMetadata.client_id, did, scope.split(/\s+/).includes(PERSONAL_SPACE_SCOPE));
  try { await redirectWithOptionalSkyreaderScope(client, handle.trim(), scope, BRAND_LINK_STATE_PREFIX + intent.nonce); }
  catch (error) { cancelBrandLinkIntent(intent.nonce); throw error; }
}
export async function unlinkBrandAccount(ownerDid: string, brandDid: string): Promise<void> {
  requireOwner(ownerDid);
  if (brandDid === ownerDid || !listBrandAccounts(ownerDid).includes(brandDid)) throw new Error("Only A Linked Delegated Account Can Be Unlinked.");
  // Disable its workspace before awaiting revocation. Its tokens stay inside the SDK.
  removeBrandAccount(ownerDid, brandDid);
  const client = await getOAuthClientForScopes(BRAND_ACCOUNT_OAUTH_SCOPES);
  await OAuthClient.prototype.revoke.call(client, brandDid);
}
