export const PROGRESSIVE_OAUTH_STATE_PREFIX = "social-wire-permissions:";
const KEY = "the-social-wire.oauth-permissions.v1";
export type ProgressiveOAuthIntent = {
  nonce: string;
  did: string;
  scope: string;
  returnPath: string;
  createdAt: number;
};
export function readProgressiveOAuthIntent(): ProgressiveOAuthIntent | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (value && typeof value.nonce === "string" && typeof value.did === "string" && typeof value.scope === "string" && typeof value.returnPath === "string" && Date.now() - value.createdAt < 600000 && Date.now() >= value.createdAt)
      return value;
  }
  catch { /* Unavailable storage cannot authorize an upgrade. */ }
  return null;
}
export function saveProgressiveOAuthIntent(intent: ProgressiveOAuthIntent): void { sessionStorage.setItem(KEY, JSON.stringify(intent)); }
export function clearProgressiveOAuthIntent(nonce?: string): void { if (!nonce || readProgressiveOAuthIntent()?.nonce === nonce)
  sessionStorage.removeItem(KEY); }
export function validateProgressiveOAuthIntent(state: string, activeDid: string | null): ProgressiveOAuthIntent {
  const intent = readProgressiveOAuthIntent();
  if (!intent || state !== PROGRESSIVE_OAUTH_STATE_PREFIX + intent.nonce || activeDid !== intent.did)
    throw new Error("Your Account Changed. Start Permission Approval Again.");
  return intent;
}
export function safePermissionReturnPath(path: string): string { return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && !/[\u0000-\u0020\u007f]/.test(path) && !/^\/(callback|login)(?:[/?#]|$)/.test(path) ? path : "/read"; }
/** Preserve an existing feature query and fragment when reporting cancellation. */
export function permissionCallbackErrorPath(path: string): string {
  const url = new URL(safePermissionReturnPath(path), "https://social-wire.invalid");
  url.searchParams.set("error", "permission_approval_cancelled");
  return url.pathname + url.search + url.hash;
}
