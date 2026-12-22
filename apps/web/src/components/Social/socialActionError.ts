const LOAD_FAILURE = /^(This social feed|Explore|Notifications|Messages) could not be loaded( or updated)?\. Please retry\.$/;

/** The shared error mappers fall back to load-failure copy, which contradicts the title of a failed action. */
export function socialActionError(message: string): string {
  return LOAD_FAILURE.test(message) ? "Please try again." : message;
}
