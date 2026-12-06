export const PERMISSION_APPROVAL_MESSAGES = {
  session_unavailable: "Couldn’t Read Your Current Sign-In. Refresh The Page And Try Again. Pending Changes Remain On This Device.",
  account_changed: "Your Account Changed. Refresh The Page And Try Again.",
  approval_in_progress: "Permission Approval Is Already In Progress. Finish Or Cancel It Before Trying Again.",
  legacy_grant_unsupported: "This Older Permission Grant Needs A Compatibility Update. Your Account And Pending Changes Are Safe.",
  pds_capability_unavailable: "Couldn’t Check Your PDS’s Spaces Support. Please Try Again.",
  existing_space_unavailable: "Your PDS Isn’t Reporting Spaces Support. Your Existing Spaces Remain Protected. Please Try Again.",
  approval_storage_unavailable: "Couldn’t Save Permission Approval On This Device. Allow Site Storage And Try Again.",
  provider_scope_rejected: "Your PDS Rejected The Requested Permissions. Your Current Session Was Kept.",
  provider_metadata_rejected: "Your PDS Couldn’t Validate The App’s Permission Metadata. Your Current Session Was Kept.",
  provider_start_failed: "Couldn’t Start The PDS Approval Request. Your Current Session Was Kept. Please Try Again.",
} as const;

export type PermissionApprovalFailure = keyof typeof PERMISSION_APPROVAL_MESSAGES;

export class PermissionApprovalError extends Error {
  constructor(readonly code: PermissionApprovalFailure, options?: ErrorOptions) {
    super(PERMISSION_APPROVAL_MESSAGES[code], options);
    this.name = "PermissionApprovalError";
  }
}

/** Only owned, fixed copy reaches the UI; SDK messages may contain credentials. */
export function permissionApprovalErrorMessage(error: unknown): string {
  return error instanceof PermissionApprovalError
    ? PERMISSION_APPROVAL_MESSAGES[error.code] ?? PERMISSION_APPROVAL_MESSAGES.provider_start_failed
    : "Couldn’t Open Permission Approval. Please Try Again.";
}

export function providerPermissionApprovalError(error: unknown): PermissionApprovalError {
  const code = error && typeof error === "object" && "error" in error ? error.error : undefined;
  return new PermissionApprovalError(code === "invalid_scope" ? "provider_scope_rejected"
    : code === "invalid_client" || code === "invalid_client_metadata" || code === "invalid_redirect_uri"
      ? "provider_metadata_rejected" : "provider_start_failed", { cause: error });
}
