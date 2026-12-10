"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { requestSocialHomeRefresh } from "@/lib/socialHomeRefresh";
import {
  GO_TO_SHORTCUT_BY_KEY,
  hasNoModifiers,
  hasOpenBlockingDialog,
  isEditableShortcutTarget,
  isPrimaryModifierPressed,
  isVideoShortcutTarget,
} from "@/lib/keyboardShortcuts";
import { SocialComposeButton } from "@/components/Social/SocialComposeButton";
import { KeyboardShortcutsDialog } from "@/components/KeyboardShortcuts/KeyboardShortcutsDialog";
import { CommandPaletteDialog } from "@/components/KeyboardShortcuts/CommandPaletteDialog";

export type KeyboardShortcutSurfaceHandlers = {
  /** Called on `j` / `ArrowDown` */
  nextItem?: () => boolean | void;
  /** Called on `k` / `ArrowUp` */
  previousItem?: () => boolean | void;
  /** Called on `o` / `Enter` */
  openItem?: () => boolean | void;
  /** Called on `v` */
  openOriginal?: () => boolean | void;
  /** Called on `m` */
  toggleRead?: () => boolean | void;
  /** Called on `Shift+A` */
  markAllRead?: () => boolean | void;
  /** Called on `u` */
  toggleUnreadFilter?: () => boolean | void;
  /** Called on `s` */
  saveItem?: () => boolean | void;
  /** Called on `e` */
  archiveItem?: () => boolean | void;
  /** Called on `r` (Reader/Saved) */
  refreshFeed?: () => boolean | void;
  /** Called on `.` (Social timeline) */
  refreshSocial?: () => boolean | void;
  /** Called on `[` */
  previousSource?: () => boolean | void;
  /** Called on `]` */
  nextSource?: () => boolean | void;
  /** Called on `l` */
  likeItem?: () => boolean | void;
  /** Called on `r` (Social timeline) */
  replyItem?: () => boolean | void;
  /** Called on `t` */
  repostItem?: () => boolean | void;
  /** Called on `q` */
  quoteItem?: () => boolean | void;
  /** Called on `b` */
  bookmarkItem?: () => boolean | void;
  /** Called on `/` */
  focusSearch?: () => boolean | void;
  /** Called on `Cmd/Ctrl+S` (works inside editors too) */
  saveDraft?: () => boolean | void;
};

type ShortcutHandlerAction = keyof KeyboardShortcutSurfaceHandlers;

type RegisteredEntry = {
  id: number;
  handlers: KeyboardShortcutSurfaceHandlers;
};

export type KeyboardShortcutsContextValue = {
  openPostComposer: () => void;
  openCommandPalette: () => void;
  openShortcutsHelp: () => void;
  registerHandlers: (handlers: KeyboardShortcutSurfaceHandlers) => () => void;
  dispatchAction: (action: ShortcutHandlerAction) => boolean;
};

const KeyboardShortcutsContext = createContext<KeyboardShortcutsContextValue | null>(null);

const GO_CHORD_TIMEOUT_MS = 1000;

export function KeyboardShortcutsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { session } = useAuth();
  const [composerSessionKey, setComposerSessionKey] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const registryRef = useRef<RegisteredEntry[]>([]);
  const nextEntryIdRef = useRef(1);
  const goChordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const awaitingGoChordRef = useRef(false);

  const clearGoChord = useCallback(() => {
    awaitingGoChordRef.current = false;
    if (goChordTimerRef.current !== null) {
      clearTimeout(goChordTimerRef.current);
      goChordTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearGoChord, [clearGoChord]);

  const openPostComposer = useCallback(() => {
    if (!session) return;
    setPaletteOpen(false);
    setHelpOpen(false);
    setComposerSessionKey((current) => current + 1);
    setComposerOpen(true);
  }, [session]);

  const closePostComposer = useCallback(() => {
    setComposerOpen(false);
  }, []);

  const openCommandPalette = useCallback(() => {
    setHelpOpen(false);
    setPaletteOpen(true);
  }, []);

  const openShortcutsHelp = useCallback(() => {
    setPaletteOpen(false);
    setHelpOpen(true);
  }, []);

  const registerHandlers = useCallback((handlers: KeyboardShortcutSurfaceHandlers) => {
    const id = nextEntryIdRef.current++;
    registryRef.current.push({ id, handlers });
    return () => {
      registryRef.current = registryRef.current.filter((entry) => entry.id !== id);
    };
  }, []);

  const dispatchAction = useCallback((action: ShortcutHandlerAction): boolean => {
    const entries = registryRef.current;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const handler = entries[index]?.handlers[action];
      if (!handler) continue;
      const result = handler();
      if (result !== false) return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return;
      }

      const key = event.key;
      const lower = key.toLowerCase();
      const primaryMod = isPrimaryModifierPressed(event);

      // Cmd/Ctrl+S — allow active editors (Articles) to save without browser Save Page.
      if (primaryMod && !event.shiftKey && lower === "s") {
        if (dispatchAction("saveDraft")) {
          event.preventDefault();
          clearGoChord();
        }
        return;
      }

      // Cmd/Ctrl+K — Quick Switcher toggle (works unless another modal is blocking).
      if (primaryMod && !event.shiftKey && lower === "k") {
        if (paletteOpen) {
          event.preventDefault();
          clearGoChord();
          setPaletteOpen(false);
          return;
        }
        if (helpOpen) {
          event.preventDefault();
          clearGoChord();
          setHelpOpen(false);
          setPaletteOpen(true);
          return;
        }
        if (!hasOpenBlockingDialog()) {
          event.preventDefault();
          clearGoChord();
          setPaletteOpen(true);
        }
        return;
      }

      // Cmd/Ctrl+N — Open New Post Composer from anywhere in the app (works in PWA/standalone windows
      // and any environment that lets the page handle Cmd/Ctrl+N; regular browser tabs also support `N`).
      if (primaryMod && !event.shiftKey && lower === "n") {
        if (session && !composerOpen && !hasOpenBlockingDialog()) {
          event.preventDefault();
          clearGoChord();
          openPostComposer();
        }
        return;
      }

      // Cmd/Ctrl+, — Open Settings when not intercepted by the browser.
      if (primaryMod && !event.shiftKey && key === ",") {
        if (!hasOpenBlockingDialog()) {
          event.preventDefault();
          clearGoChord();
          router.push("/me/settings");
        }
        return;
      }

      // Never trigger single-key or G-chord shortcuts while typing or in video player controls.
      if (isEditableShortcutTarget(event.target) || isVideoShortcutTarget(event.target)) {
        clearGoChord();
        return;
      }

      // `?` toggles the Keyboard Shortcuts cheatsheet even while it is open.
      if (key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (helpOpen) {
          event.preventDefault();
          clearGoChord();
          setHelpOpen(false);
          return;
        }
        if (!hasOpenBlockingDialog()) {
          event.preventDefault();
          clearGoChord();
          setHelpOpen(true);
        }
        return;
      }

      // Ignore all other single-key / chord shortcuts while a modal dialog or sheet is open.
      if (hasOpenBlockingDialog()) {
        clearGoChord();
        return;
      }

      // Handle pending `G` chord second key.
      if (awaitingGoChordRef.current) {
        clearGoChord();
        if (hasNoModifiers(event)) {
          const target = GO_TO_SHORTCUT_BY_KEY.get(lower);
          if (target) {
            event.preventDefault();
            if (target.href === "/social") requestSocialHomeRefresh();
            router.push(target.href);
            return;
          }
        }
      }

      // Start `G` navigation chord.
      if (hasNoModifiers(event) && lower === "g") {
        event.preventDefault();
        awaitingGoChordRef.current = true;
        goChordTimerRef.current = setTimeout(() => {
          awaitingGoChordRef.current = false;
          goChordTimerRef.current = null;
        }, GO_CHORD_TIMEOUT_MS);
        return;
      }

      // `Shift+A` — Mark All as Read.
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.shiftKey && lower === "a") {
        if (dispatchAction("markAllRead")) {
          event.preventDefault();
        }
        return;
      }

      if (!hasNoModifiers(event)) return;

      // Global `N` — New Post from anywhere in the app (browser-safe companion to Cmd/Ctrl+N).
      if (lower === "n" && session) {
        event.preventDefault();
        openPostComposer();
        return;
      }

      // `/` — Focus search on Explore, or open Quick Switcher elsewhere.
      if (key === "/") {
        event.preventDefault();
        if (!dispatchAction("focusSearch")) {
          setPaletteOpen(true);
        }
        return;
      }

      // Surface-scoped single-key shortcuts.
      let handled = false;
      switch (key) {
        case "j":
        case "ArrowDown":
          handled = dispatchAction("nextItem");
          break;
        case "k":
        case "ArrowUp":
          handled = dispatchAction("previousItem");
          break;
        case "o":
          handled = dispatchAction("openItem");
          break;
        case "Enter": {
          // Only hijack Enter when focus isn't already on an interactive button/link.
          const interactive =
            event.target instanceof Element &&
            Boolean(event.target.closest("a, button, summary, [role='button'], [role='menuitem']"));
          if (!interactive) {
            handled = dispatchAction("openItem");
          }
          break;
        }
        case "v":
          handled = dispatchAction("openOriginal");
          break;
        case "m":
          handled = dispatchAction("toggleRead");
          break;
        case "u":
          handled = dispatchAction("toggleUnreadFilter");
          break;
        case "s":
          handled = dispatchAction("saveItem");
          break;
        case "e":
          handled = dispatchAction("archiveItem");
          break;
        case "r":
          handled = dispatchAction("replyItem") || dispatchAction("refreshFeed");
          break;
        case ".":
          handled = dispatchAction("refreshSocial");
          break;
        case "[":
          handled = dispatchAction("previousSource");
          break;
        case "]":
          handled = dispatchAction("nextSource");
          break;
        case "l":
          handled = dispatchAction("likeItem");
          break;
        case "t":
          handled = dispatchAction("repostItem");
          break;
        case "q":
          handled = dispatchAction("quoteItem");
          break;
        case "b":
          handled = dispatchAction("bookmarkItem");
          break;
        default:
          break;
      }

      if (handled) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    clearGoChord,
    composerOpen,
    dispatchAction,
    helpOpen,
    openPostComposer,
    paletteOpen,
    router,
    session,
  ]);

  const value = useMemo<KeyboardShortcutsContextValue>(
    () => ({
      openPostComposer,
      openCommandPalette,
      openShortcutsHelp,
      registerHandlers,
      dispatchAction,
    }),
    [dispatchAction, openCommandPalette, openPostComposer, openShortcutsHelp, registerHandlers],
  );

  return (
    <KeyboardShortcutsContext.Provider value={value}>
      {children}
      {composerOpen && session ? (
        <SocialComposeButton
          key={`${session.did}:global:${composerSessionKey}`}
          autoOpen
          hideTrigger
          onClose={closePostComposer}
        />
      ) : null}
      <KeyboardShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
      <CommandPaletteDialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenPostComposer={openPostComposer}
        onOpenShortcutsHelp={openShortcutsHelp}
      />
    </KeyboardShortcutsContext.Provider>
  );
}

export function useKeyboardShortcutsOptional(): KeyboardShortcutsContextValue | null {
  return useContext(KeyboardShortcutsContext);
}

/**
 * Register surface-specific keyboard shortcut handlers while a component is mounted.
 * Safe to call outside `KeyboardShortcutsProvider` (e.g., isolated component tests).
 */
export function useKeyboardShortcutHandlers(handlers: KeyboardShortcutSurfaceHandlers) {
  const ctx = useContext(KeyboardShortcutsContext);
  const latestRef = useRef(handlers);
  useEffect(() => {
    latestRef.current = handlers;
  });

  useEffect(() => {
    if (!ctx) return;
    const call = (action: ShortcutHandlerAction) => () => {
      const handler = latestRef.current[action];
      if (!handler) return false;
      return handler() !== false;
    };
    const proxy: KeyboardShortcutSurfaceHandlers = {
      nextItem: call("nextItem"),
      previousItem: call("previousItem"),
      openItem: call("openItem"),
      openOriginal: call("openOriginal"),
      toggleRead: call("toggleRead"),
      markAllRead: call("markAllRead"),
      toggleUnreadFilter: call("toggleUnreadFilter"),
      saveItem: call("saveItem"),
      archiveItem: call("archiveItem"),
      refreshFeed: call("refreshFeed"),
      refreshSocial: call("refreshSocial"),
      previousSource: call("previousSource"),
      nextSource: call("nextSource"),
      likeItem: call("likeItem"),
      replyItem: call("replyItem"),
      repostItem: call("repostItem"),
      quoteItem: call("quoteItem"),
      bookmarkItem: call("bookmarkItem"),
      focusSearch: call("focusSearch"),
      saveDraft: call("saveDraft"),
    };
    return ctx.registerHandlers(proxy);
  }, [ctx]);
}
