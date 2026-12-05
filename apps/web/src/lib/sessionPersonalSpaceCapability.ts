import type { OAuthSession } from "@atproto/oauth-client-browser";
import { pdsSupportsPersonalSpaces } from "@/lib/personalSpaceCapability";

const capabilities = new WeakMap<OAuthSession, Promise<boolean>>();

/** Cache confirmed capability per OAuth handle; transient failures remain retryable. */
export function sessionSupportsPersonalSpaces(session: OAuthSession): Promise<boolean> {
  const cached = capabilities.get(session);
  if (cached) return cached;
  const pending = session.getTokenInfo().then(({ aud }) => {
    if (typeof aud !== "string") throw new Error("Could Not Determine Your PDS.");
    return pdsSupportsPersonalSpaces(new URL(aud));
  });
  capabilities.set(session, pending);
  void pending.catch(() => {
    if (capabilities.get(session) === pending) capabilities.delete(session);
  });
  return pending;
}
