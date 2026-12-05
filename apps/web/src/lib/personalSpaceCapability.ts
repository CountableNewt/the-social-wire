import { LATR_PERSONAL_SPACE_OAUTH_SCOPE, isUnsupportedSpacesResponse } from "latr-packages/gateway-client";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";

/** An unauthenticated endpoint probe avoids requesting unknown scopes from older PDSes. */
export async function pdsSupportsPersonalSpaces(pds: URL, request: typeof fetch = fetch): Promise<boolean> {
  const endpoint = new URL("/xrpc/com.atproto.space.listSpaces", pds);
  const response = await request(endpoint, { signal: AbortSignal.timeout(15_000), redirect: "error", credentials: "omit" });
  let body: unknown;
  try { body = await response.json(); } catch { throw new Error("Could not determine whether this PDS supports Spaces."); }
  if (response.ok && body && typeof body === "object" && "spaces" in body && Array.isArray(body.spaces)) return true;
  const code = body && typeof body === "object" && "error" in body ? body.error : undefined;
  if (isUnsupportedSpacesResponse(response.status, body)) return false;
  if ([401, 403].includes(response.status) && ["AuthRequired", "AuthenticationRequired", "InsufficientScope"].includes(String(code))) return true;
  throw new Error("Could not determine whether this PDS supports Spaces. Retry sign-in.");
}

export function personalSpaceAwareScopes(scopes: string, supported: boolean): string {
  return supported ? scopes : scopes.split(/\s+/).filter(scope => scope !== PERSONAL_SPACE_SCOPE && scope !== LATR_PERSONAL_SPACE_OAUTH_SCOPE).join(" ");
}
