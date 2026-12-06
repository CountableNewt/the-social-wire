import { afterEach, expect, it, mock } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { LATR_PERSONAL_SPACE_OAUTH_SCOPE } from "latr-packages/gateway-client";
import { hasSessionFeatureScopes, OAUTH_FEATURE_SCOPES } from "@/lib/progressiveOAuthScopes";
import { readProgressiveOAuthIntent } from "@/lib/progressiveOAuthIntent";

const originalFetch = globalThis.fetch;
const publicScopes = OAUTH_FEATURE_SCOPES.readLater.filter(scope => scope !== LATR_PERSONAL_SPACE_OAUTH_SCOPE);
const session = (scopes: readonly string[] = publicScopes) => ({
  did: "did:plc:read-later-viewer",
  getTokenInfo: async () => ({ scope: ["atproto", ...scopes].join(" "), aud: "https://pds.example" }),
}) as unknown as OAuthSession;

afterEach(() => { globalThis.fetch = originalFetch; });

it("allows a confirmed unsupported PDS public grant without opening OAuth and caches the probe", async () => {
  const request = mock(async () => Response.json({ error: "MethodNotImplemented" }, { status: 501 }));
  globalThis.fetch = request as unknown as typeof fetch;
  const handle = session();
  expect(await hasSessionFeatureScopes(handle, "readLater")).toBe(true);
  expect(await hasSessionFeatureScopes(handle, "readLater")).toBe(true);
  expect(readProgressiveOAuthIntent()).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("requires an upgrade for an old public grant on a PDS that supports Spaces", async () => {
  const request = mock(async () => Response.json({ spaces: [] }));
  globalThis.fetch = request as unknown as typeof fetch;
  const handle = session();
  expect(await hasSessionFeatureScopes(handle, "readLater")).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps unknown capability closed and retries instead of caching a transient failure", async () => {
  const request = mock(async () => Response.json({ error: "Unavailable" }, { status: 503 }));
  globalThis.fetch = request as unknown as typeof fetch;
  const handle = session();
  await expect(hasSessionFeatureScopes(handle, "readLater")).rejects.toThrow("Could not determine");
  await expect(hasSessionFeatureScopes(handle, "readLater")).rejects.toThrow("Could not determine");
  expect(request).toHaveBeenCalledTimes(2);
});

it("preserves every other Read Later permission on unsupported PDSes", async () => {
  const request = mock(async () => Response.json({ error: "MethodNotImplemented" }, { status: 501 }));
  globalThis.fetch = request as unknown as typeof fetch;
  expect(await hasSessionFeatureScopes(session(publicScopes.slice(1)), "readLater")).toBe(false);
  expect(request).not.toHaveBeenCalled();
});
