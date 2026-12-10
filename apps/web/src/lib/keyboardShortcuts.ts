export type ShortcutKeyGroup = {
  id: string;
  title: string;
  items: readonly ShortcutCheatsheetItem[];
};

export type ShortcutCheatsheetItem = {
  id: string;
  label: string;
  /** Each entry is an alternative shortcut chord (e.g. `[["mod", "N"], ["N"]]`). */
  combos: readonly (readonly string[])[];
  /** Join tokens with "+" (simultaneous) or "then" (sequence). Defaults to "chord" when length > 1 and starts with "G". */
  sequence?: boolean;
};

export type GoToShortcutTarget = {
  key: string;
  href: string;
  label: string;
};

export const GO_TO_SHORTCUTS: readonly GoToShortcutTarget[] = [
  { key: "h", href: "/social", label: "Social Home" },
  { key: "n", href: "/social/notifications", label: "Notifications" },
  { key: "m", href: "/social/messages", label: "Messages" },
  { key: "e", href: "/social/explore", label: "Explore" },
  { key: "b", href: "/social/bookmarks", label: "Bookmarks" },
  { key: "d", href: "/social/drafts", label: "Drafts" },
  { key: "r", href: "/read", label: "Reader" },
  { key: "s", href: "/saved", label: "Saved" },
  { key: "a", href: "/archive", label: "Archive" },
  { key: "p", href: "/me", label: "Profile" },
  { key: ",", href: "/me/settings", label: "Settings" },
] as const;

export const GO_TO_SHORTCUT_BY_KEY = new Map<string, GoToShortcutTarget>(
  GO_TO_SHORTCUTS.map((target) => [target.key, target]),
);

export const KEYBOARD_SHORTCUT_GROUPS: readonly ShortcutKeyGroup[] = [
  {
    id: "global",
    title: "Global",
    items: [
      { id: "new-post", label: "New Post (From Anywhere)", combos: [["mod", "N"], ["N"]] },
      { id: "command-palette", label: "Quick Switcher", combos: [["mod", "K"]] },
      { id: "search", label: "Focus Search / Quick Switcher", combos: [["/"]] },
      { id: "toggle-sidebar", label: "Toggle Sidebar", combos: [["mod", "B"]] },
      { id: "help", label: "Keyboard Shortcuts", combos: [["?"]] },
      { id: "dismiss", label: "Close Dialog or Lightbox", combos: [["Esc"]] },
    ],
  },
  {
    id: "navigation",
    title: "Navigation",
    items: [
      { id: "go-social", label: "Go to Social Home", combos: [["G", "H"]], sequence: true },
      { id: "go-notifications", label: "Go to Notifications", combos: [["G", "N"]], sequence: true },
      { id: "go-messages", label: "Go to Messages", combos: [["G", "M"]], sequence: true },
      { id: "go-explore", label: "Go to Explore", combos: [["G", "E"]], sequence: true },
      { id: "go-bookmarks", label: "Go to Bookmarks", combos: [["G", "B"]], sequence: true },
      { id: "go-drafts", label: "Go to Drafts", combos: [["G", "D"]], sequence: true },
      { id: "go-read", label: "Go to Reader", combos: [["G", "R"]], sequence: true },
      { id: "go-saved", label: "Go to Saved", combos: [["G", "S"]], sequence: true },
      { id: "go-archive", label: "Go to Archive", combos: [["G", "A"]], sequence: true },
      { id: "go-profile", label: "Go to Profile", combos: [["G", "P"]], sequence: true },
      { id: "go-settings", label: "Go to Settings", combos: [["G", ","]], sequence: true },
    ],
  },
  {
    id: "reader",
    title: "Reader & Read Later",
    items: [
      { id: "reader-next-prev", label: "Next / Previous Article", combos: [["J"], ["K"]] },
      { id: "reader-open", label: "Open Focused Article", combos: [["O"], ["Enter"]] },
      { id: "reader-original", label: "Open Original Article in New Tab", combos: [["V"]] },
      { id: "reader-toggle-read", label: "Toggle Read / Unread", combos: [["M"]] },
      { id: "reader-mark-all", label: "Mark All as Read", combos: [["Shift", "A"]] },
      { id: "reader-filter", label: "Toggle Unread / All Filter", combos: [["U"]] },
      { id: "reader-save", label: "Save to Read Later", combos: [["S"]] },
      { id: "reader-archive", label: "Archive / Unarchive Saved Link", combos: [["E"]] },
      { id: "reader-refresh", label: "Refresh Feed", combos: [["R"]] },
      { id: "reader-pub-step", label: "Previous / Next Publication", combos: [["["], ["]"]] },
      { id: "reader-scroll", label: "Page Down / Up in Reader", combos: [["Space"], ["Shift", "Space"]] },
    ],
  },
  {
    id: "social",
    title: "Social Timeline",
    items: [
      { id: "social-next-prev", label: "Next / Previous Post", combos: [["J"], ["K"]] },
      { id: "social-open", label: "Open Focused Post Thread", combos: [["Enter"], ["O"]] },
      { id: "social-like", label: "Like / Unlike Post", combos: [["L"]] },
      { id: "social-reply", label: "Reply to Post", combos: [["R"]] },
      { id: "social-repost", label: "Repost Focused Post", combos: [["T"]] },
      { id: "social-quote", label: "Quote Focused Post", combos: [["Q"]] },
      { id: "social-bookmark", label: "Bookmark / Remove Bookmark", combos: [["B"]] },
      { id: "social-refresh", label: "Refresh Timeline", combos: [["."]] },
      { id: "social-photos", label: "Step Through Photos", combos: [["←"], ["→"]] },
    ],
  },
  {
    id: "composer",
    title: "Composer & Articles",
    items: [
      { id: "composer-submit", label: "Publish Post / Reply / Quote", combos: [["mod", "Enter"]] },
      { id: "composer-add-segment", label: "Add Post to Thread", combos: [["mod", "Shift", "Enter"]] },
      { id: "articles-save", label: "Save Article Draft", combos: [["mod", "S"]] },
    ],
  },
] as const;

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent ??
    "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function formatShortcutToken(token: string, mac: boolean): string {
  switch (token) {
    case "mod":
      return mac ? "⌘" : "Ctrl";
    case "Shift":
      return mac ? "⇧" : "Shift";
    case "Alt":
      return mac ? "⌥" : "Alt";
    case "Enter":
      return "↵";
    default:
      return token;
  }
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], .ProseMirror, .cm-editor',
    ),
  );
}

export function isVideoShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('[aria-label="Video Viewer"], [data-social-video-player="true"], video'),
  );
}

export function hasOpenBlockingDialog(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): boolean {
  if (!doc) return false;
  return Boolean(
    doc.querySelector(
      '[role="dialog"]:not([hidden]):not([data-closed]), [role="alertdialog"]:not([hidden]):not([data-closed]), dialog[open][aria-modal="true"], [data-slot="dialog-content"]:not([data-closed]), [data-slot="sheet-content"]:not([data-closed])',
    ),
  );
}

export function isPrimaryModifierPressed(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">,
): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey;
}

export function hasNoModifiers(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

export function findElementByDataAttribute(
  root: ParentNode | null | undefined,
  attribute: string,
  value: string,
): HTMLElement | null {
  if (!root) return null;
  for (const node of root.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
    if (node.getAttribute(attribute) === value) return node;
  }
  return null;
}
