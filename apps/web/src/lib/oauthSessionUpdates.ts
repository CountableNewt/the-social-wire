import type { OAuthSession } from "@atproto/oauth-client-browser";

const revisions = new Map<string, number>();
const publicKeys = new Map<string, string>();
const handles = new WeakMap<OAuthSession, { revision: number; key?: string }>();
const listeners = new Set<(did: string) => void>();

/** Compare public signing material only; never serialize private JWK fields. */
function publicSigningKey(key: unknown): string | undefined {
  if (!key || typeof key !== "object") return;
  const value = key as { jwk?: unknown; publicJwk?: unknown };
  const source = value.jwk ?? value.publicJwk;
  if (!source || typeof source !== "object") return;
  const jwk = source as Record<string, unknown>;
  const fields = jwk.kty === "EC" ? ["kty", "crv", "x", "y"]
    : jwk.kty === "OKP" ? ["kty", "crv", "x"]
    : jwk.kty === "RSA" ? ["kty", "n", "e"] : [];
  if (!fields.length || fields.some(field => typeof jwk[field] !== "string")) return;
  return JSON.stringify(fields.map(field => jwk[field]));
}

export function oauthSessionRevision(did: string): number { return revisions.get(did) ?? 0; }
export function notifyOAuthSessionUpdated(did: string, signingKey?: unknown): void {
  if (signingKey !== undefined) {
    const next = publicSigningKey(signingKey);
    if (!next) return;
    const prior = publicKeys.get(did);
    publicKeys.set(did, next);
    // An ordinary refresh retains its key. Aborting its successful mutation
    // would invite a duplicate retry, so only replacement keys retire handles.
    if (prior === undefined || prior === next) return;
  }
  revisions.set(did, oauthSessionRevision(did) + 1);
  // SDK hooks run inside its token-storage lock. Never await restoration here.
  for (const listener of listeners) listener(did);
}
export function onOAuthSessionUpdated(listener: (did: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function trackOAuthSession(session: OAuthSession, restoredAtRevision?: number): OAuthSession {
  if (!handles.has(session)) {
    const key = publicSigningKey(session.server?.dpopKey);
    // A stable, fresh SDK restore reads the durable store. This also repairs
    // an onUpdate hook emitted by SDK setStored after a failed storage write.
    if (key && (!publicKeys.has(session.did) || restoredAtRevision === oauthSessionRevision(session.did))) publicKeys.set(session.did, key);
    handles.set(session, { revision: oauthSessionRevision(session.did), key });
  }
  return session;
}
export function isCurrentOAuthSession(session: OAuthSession): boolean {
  const tracked = handles.get(session);
  return (!tracked || tracked.revision === oauthSessionRevision(session.did))
    && (!tracked?.key || !publicKeys.has(session.did) || tracked.key === publicKeys.get(session.did));
}
export function assertCurrentOAuthSession(session: OAuthSession): void {
  if (!isCurrentOAuthSession(session)) throw new DOMException("Account Permissions Changed. Retry With The Updated Session.", "AbortError");
}
