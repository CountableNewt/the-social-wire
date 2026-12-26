/** After a client credential rejection from the L@tr gateway proxy, skip enrichment calls this session. */
let authRejected = false;

export function isLatrGatewayAuthRejected(): boolean {
  return authRejected;
}

export function markLatrGatewayAuthRejected(): void {
  authRejected = true;
}

export function resetLatrGatewayAuthRejectedForTests(): void {
  authRejected = false;
}

export function isLatrGatewayInvalidClientCredentialResponse(
  status: number,
  body: { error?: string; message?: string }
): boolean {
  const code = body.error?.trim().toLowerCase();
  if (status === 401) return code === "clientauthrequired" || code === "client_auth_required";
  if (status !== 403 && status !== 503) return false;
  const message = body.message?.trim().toLowerCase() ?? "";
  return (
    code === "invalid_client_credential" ||
    code === "missing_client_credential" ||
    message.includes("invalid gateway client credentials") ||
    message.includes("latr_gateway_client_id")
  );
}

export function latrGatewayCredentialsHelpText(): string {
  return (
    "L@tr gateway credentials must be configured on AppView " +
    "(LATR_GATEWAY_CLIENT_ID + LATR_GATEWAY_API_KEY, or LATR_GATEWAY_CLIENT_CREDENTIAL). " +
    "Contact the site operator if save/archive actions fail."
  );
}
