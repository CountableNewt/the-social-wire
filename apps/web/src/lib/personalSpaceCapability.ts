import { LATR_PERSONAL_SPACE_OAUTH_SCOPE, isUnsupportedSpacesResponse } from "latr-packages/gateway-client";
import { PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE } from "@/lib/personalSpaceClient";

/** An unauthenticated endpoint probe avoids requesting unknown scopes from older PDSes. */
export async function pdsSupportsPersonalSpaces(pds: URL, request: typeof fetch = fetch): Promise<boolean> {
  const endpoint = new URL("/xrpc/com.atproto.space.listSpaces", pds);
  const response = await request(endpoint, { signal: AbortSignal.timeout(15_000), redirect: "error", credentials: "omit" });
  let body: unknown;
  try { body = await response.json(); } catch { throw new Error("Could not determine whether this PDS supports Spaces."); }
  if (response.ok && body && typeof body === "object" && "spaces" in body && Array.isArray(body.spaces)) return true;
  const code = body && typeof body === "object" && "error" in body ? body.error : undefined;
  if (isUnsupportedSpacesResponse(response.status, body)) return false;
  if ([401, 403].includes(response.status) && ["AuthMissing", "AuthRequired", "AuthenticationRequired", "InsufficientScope"].includes(String(code))) {
    // Some PDS front doors return the same authentication challenge for unknown
    // XRPC methods. Require a method-specific schema error before adding scopes.
    const validation = await request(new URL("/xrpc/com.atproto.space.getSpace", pds), {
      signal: AbortSignal.timeout(15_000), redirect: "error", credentials: "omit",
    });
    let validationBody: unknown;
    try { validationBody = await validation.json(); } catch { throw new Error("Could not determine whether this PDS supports Spaces."); }
    if (isUnsupportedSpacesResponse(validation.status, validationBody)) return false;
    if (validation.status === 400 && validationBody && typeof validationBody === "object"
      && "error" in validationBody && validationBody.error === "InvalidRequest"
      && "message" in validationBody && typeof validationBody.message === "string"
      && /^Invalid com\.atproto\.space\.getSpace params: Missing required key ["']space["']$/.test(validationBody.message)) return true;
  }
  throw new Error("Could not determine whether this PDS supports Spaces. Retry sign-in.");
}

export function personalSpaceAwareScopes(scopes: string, supported: boolean): string {
  return supported ? scopes : scopes.split(/\s+/).filter(scope => scope !== PERSONAL_SPACE_SCOPE && scope !== SCHEDULE_SPACE_SCOPE && scope !== LATR_PERSONAL_SPACE_OAUTH_SCOPE).join(" ");
}
