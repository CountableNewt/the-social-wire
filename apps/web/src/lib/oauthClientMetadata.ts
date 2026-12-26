/**
 * Hosted OAuth `client_id` for a web origin. AppView serves dynamic
 * metadata on the same origin as the browser.
 */
export function hostedOAuthClientIdForOrigin(origin: string): string {
  return `${origin.replace(/\/$/, "")}/oauth-client-metadata.json`;
}

/**
 * Resolve hosted OAuth client_id in the browser.
 * An explicit client ID remains available for intentional nonstandard deployments.
 */
export function resolveHostedOAuthClientId(origin: string): string {
  const explicit = process.env.NEXT_PUBLIC_ATPROTO_CLIENT_ID?.trim();
  if (explicit) return explicit;
  return hostedOAuthClientIdForOrigin(origin);
}
