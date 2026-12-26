const SIGN_IN_UNAVAILABLE_MESSAGE =
  "Sign-in is temporarily unavailable. This isn't a problem with your handle. Please try again in a few minutes.";

// The OAuth SDK throws plain TypeErrors when our own client metadata cannot be
// loaded, so its message is the only way to tell an outage from a bad handle.
const CLIENT_UNAVAILABLE = /^(Failed to fetch client metadata|Invalid client metadata content type|OAuth client load\b)/;

/** Explains failures to load our sign-in client without exposing SDK wording. */
export function signInErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  return CLIENT_UNAVAILABLE.test(error.message) ? SIGN_IN_UNAVAILABLE_MESSAGE : error.message;
}
