import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as navigation from "next/navigation";
import * as auth from "@/hooks/useAuth";
import * as sidebarCtx from "@/contexts/PublicationSidebarContext";
import * as compose from "@/components/Social/SocialComposeButton";
import {
  formatShortcutToken,
  hasOpenBlockingDialog,
  isEditableShortcutTarget,
  isVideoShortcutTarget,
} from "@/lib/keyboardShortcuts";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";
import {
  KeyboardShortcutsProvider,
  useKeyboardShortcutHandlers,
  type KeyboardShortcutSurfaceHandlers,
} from "@/contexts/KeyboardShortcutsContext";

const restores: (() => void)[] = [];
let pushMock: ReturnType<typeof mock>;
let composerProps: Array<React.ComponentProps<typeof compose.SocialComposeButton>>;

beforeEach(() => {
  pushMock = mock(() => {});
  composerProps = [];
  const pendingFrames = new Set<ReturnType<typeof setTimeout>>();
  for (const [name, value] of Object.entries({
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = setTimeout(() => {
        pendingFrames.delete(id);
        callback(performance.now());
      }, 0);
      pendingFrames.add(id);
      return id;
    },
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => {
      pendingFrames.delete(id);
      clearTimeout(id);
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => {
      for (const frame of pendingFrames) clearTimeout(frame);
      pendingFrames.clear();
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const spies = [
    spyOn(navigation, "useRouter").mockReturnValue({
      push: pushMock,
      replace: mock(() => {}),
      back: mock(() => {}),
      forward: mock(() => {}),
      refresh: mock(() => {}),
      prefetch: mock(() => {}),
    } as unknown as ReturnType<typeof navigation.useRouter>),
    spyOn(auth, "useAuth").mockReturnValue({
      session: { did: "did:plc:viewer" },
      isLoading: false,
      getOAuthSession: () => null,
      oauthSessionReloadSeq: 0,
      signOut: async () => {},
    } as unknown as ReturnType<typeof auth.useAuth>),
    spyOn(sidebarCtx, "useSidebarProjection").mockReturnValue({
      publicationSidebarProjection: undefined,
      cachedProjection: undefined,
      folders: [{ uri: "at://did:plc:viewer/app.thesocialwire.folder/tech", cid: "cid1", value: { name: "Tech" } }],
      prefsMap: new Map(),
      allPublicationRows: [
        {
          publicationId: "at://did:plc:pub/site.standard.publication/main",
          title: "Daily Wire",
          authorDid: "did:plc:pub",
          authorHandle: "daily.wire",
          discoveredAt: "2026-01-01T00:00:00Z",
        },
      ],
      folderMap: new Map(),
      myPublications: [],
      unfolderedPubs: [],
      followingTabPublications: [],
      sidebarRowsById: undefined,
      enrollAuthorDids: [],
      unreadCountsByPublicationId: new Map(),
      unreadCountsLoading: false,
    } as unknown as ReturnType<typeof sidebarCtx.useSidebarProjection>),
    spyOn(compose, "SocialComposeButton").mockImplementation((props = {}) => {
      composerProps.push(props);
      return (
        <div role="dialog" aria-label="Mock Global Composer">
          <button type="button" onClick={() => props.onClose?.()}>
            Close Mock Composer
          </button>
        </div>
      );
    }),
  ];
  restores.push(...spies.map((spy) => () => spy.mockRestore()));
});

afterEach(() => {
  cleanup();
  while (restores.length > 0) restores.pop()?.();
});

describe("keyboardShortcuts helpers", () => {
  it("detects editable targets and ignores non-editable elements", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const button = document.createElement("button");
    expect(isEditableShortcutTarget(input)).toBe(true);
    expect(isEditableShortcutTarget(textarea)).toBe(true);
    expect(isEditableShortcutTarget(editable)).toBe(true);
    expect(isEditableShortcutTarget(button)).toBe(false);
  });

  it("distinguishes inline video viewer regions from blocking modal dialogs", () => {
    const inlineVideo = document.createElement("dialog");
    inlineVideo.setAttribute("open", "");
    inlineVideo.setAttribute("role", "region");
    inlineVideo.setAttribute("aria-label", "Video Viewer");
    const videoButton = document.createElement("button");
    inlineVideo.appendChild(videoButton);
    document.body.appendChild(inlineVideo);

    expect(isVideoShortcutTarget(videoButton)).toBe(true);
    expect(hasOpenBlockingDialog(document)).toBe(false);

    const modal = document.createElement("dialog");
    modal.setAttribute("open", "");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);

    expect(hasOpenBlockingDialog(document)).toBe(true);
    inlineVideo.remove();
    modal.remove();
  });

  it("formats modifier tokens per platform", () => {
    expect(formatShortcutToken("mod", true)).toBe("⌘");
    expect(formatShortcutToken("mod", false)).toBe("Ctrl");
    expect(formatShortcutToken("Shift", true)).toBe("⇧");
    expect(formatShortcutToken("Enter", false)).toBe("↵");
  });
});

function SurfaceHarness({ handlers }: { handlers: KeyboardShortcutSurfaceHandlers }) {
  useKeyboardShortcutHandlers(handlers);
  return (
    <div>
      <input aria-label="Text Input" />
      <div data-testid="surface">Ready</div>
    </div>
  );
}

describe("KeyboardShortcutsProvider", () => {
  it("opens the global post composer on Cmd+N, Ctrl+N, and unmodified N", () => {
    render(
      <KeyboardShortcutsProvider>
        <SurfaceHarness handlers={{}} />
      </KeyboardShortcutsProvider>,
    );

    fireEvent.keyDown(window, { key: "n", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Mock Global Composer" })).toBeTruthy();
    expect(composerProps.at(-1)?.autoOpen).toBe(true);
    expect(composerProps.at(-1)?.hideTrigger).toBe(true);

    fireEvent.click(screen.getByText("Close Mock Composer"));
    expect(screen.queryByRole("dialog", { name: "Mock Global Composer" })).toBeNull();

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Mock Global Composer" })).toBeTruthy();

    fireEvent.click(screen.getByText("Close Mock Composer"));
    fireEvent.keyDown(window, { key: "n" });
    expect(screen.getByRole("dialog", { name: "Mock Global Composer" })).toBeTruthy();
  });

  it("does not trigger unmodified N while typing in an input", () => {
    render(
      <KeyboardShortcutsProvider>
        <SurfaceHarness handlers={{}} />
      </KeyboardShortcutsProvider>,
    );
    const input = screen.getByLabelText("Text Input");
    fireEvent.keyDown(input, { key: "n" });
    expect(screen.queryByRole("dialog", { name: "Mock Global Composer" })).toBeNull();
  });

  it("navigates with G-chord shortcuts", () => {
    render(
      <KeyboardShortcutsProvider>
        <SurfaceHarness handlers={{}} />
      </KeyboardShortcutsProvider>,
    );

    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "h" });
    expect(pushMock).toHaveBeenCalledWith("/social");

    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "r" });
    expect(pushMock).toHaveBeenCalledWith("/read");

    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "s" });
    expect(pushMock).toHaveBeenCalledWith("/saved");

    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "," });
    expect(pushMock).toHaveBeenCalledWith("/me/settings");
  });

  it("opens Keyboard Shortcuts cheatsheet on ? and Quick Switcher on Cmd+K", () => {
    render(
      <KeyboardShortcutsProvider>
        <SurfaceHarness handlers={{}} />
      </KeyboardShortcutsProvider>,
    );

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    expect(screen.getByRole("heading", { name: "Keyboard Shortcuts" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    expect(screen.queryByRole("heading", { name: "Keyboard Shortcuts" })).toBeNull();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const search = screen.getByRole("textbox", { name: "Quick Switcher" });
    fireEvent.change(search, { target: { value: "Daily Wire" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith(
      `/read/${encodeURIComponent("at://did:plc:pub/site.standard.publication/main")}`,
    );
  });

  it("dispatches surface-scoped reader, social, search, and Cmd+S draft save handlers", () => {
    const calls: string[] = [];
    render(
      <KeyboardShortcutsProvider>
        <SurfaceHarness
          handlers={{
            nextItem: () => { calls.push("next"); return true; },
            previousItem: () => { calls.push("prev"); return true; },
            openItem: () => { calls.push("open"); return true; },
            openOriginal: () => { calls.push("orig"); return true; },
            toggleRead: () => { calls.push("read"); return true; },
            markAllRead: () => { calls.push("markAll"); return true; },
            toggleUnreadFilter: () => { calls.push("unread"); return true; },
            saveItem: () => { calls.push("save"); return true; },
            archiveItem: () => { calls.push("archive"); return true; },
            refreshSocial: () => { calls.push("refreshSocial"); return true; },
            previousSource: () => { calls.push("prevSrc"); return true; },
            nextSource: () => { calls.push("nextSrc"); return true; },
            likeItem: () => { calls.push("like"); return true; },
            replyItem: () => { calls.push("reply"); return true; },
            repostItem: () => { calls.push("repost"); return true; },
            quoteItem: () => { calls.push("quote"); return true; },
            bookmarkItem: () => { calls.push("bookmark"); return true; },
            focusSearch: () => { calls.push("search"); return true; },
            saveDraft: () => { calls.push("saveDraft"); return true; },
          }}
        />
      </KeyboardShortcutsProvider>,
    );

    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "k" });
    fireEvent.keyDown(window, { key: "o" });
    fireEvent.keyDown(window, { key: "v" });
    fireEvent.keyDown(window, { key: "m" });
    fireEvent.keyDown(window, { key: "A", shiftKey: true });
    fireEvent.keyDown(window, { key: "u" });
    fireEvent.keyDown(window, { key: "s" });
    fireEvent.keyDown(window, { key: "e" });
    fireEvent.keyDown(window, { key: "." });
    fireEvent.keyDown(window, { key: "[" });
    fireEvent.keyDown(window, { key: "]" });
    fireEvent.keyDown(window, { key: "l" });
    fireEvent.keyDown(window, { key: "r" });
    fireEvent.keyDown(window, { key: "t" });
    fireEvent.keyDown(window, { key: "q" });
    fireEvent.keyDown(window, { key: "b" });
    fireEvent.keyDown(window, { key: "/" });

    // Cmd+S works even when focused in an editable input.
    const input = screen.getByLabelText("Text Input");
    fireEvent.keyDown(input, { key: "s", metaKey: true });

    expect(calls).toEqual([
      "next",
      "prev",
      "open",
      "orig",
      "read",
      "markAll",
      "unread",
      "save",
      "archive",
      "refreshSocial",
      "prevSrc",
      "nextSrc",
      "like",
      "reply",
      "repost",
      "quote",
      "bookmark",
      "search",
      "saveDraft",
    ]);
  });
});

describe("handlePostComposerShortcut", () => {
  it("adds a thread segment on Cmd/Ctrl+Shift+Enter without submitting", () => {
    const onSubmit = mock(() => {});
    const onAddSegment = mock(() => {});
    render(
      <form
        onKeyDown={(event) => handlePostComposerShortcut(event, { onAddSegment })}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <textarea aria-label="Post Text" />
        <button type="submit">Post</button>
      </form>,
    );

    const textarea = screen.getByLabelText("Post Text");
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true, shiftKey: true });
    expect(onAddSegment).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(0);

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true, shiftKey: true });
    expect(onAddSegment).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenCalledTimes(0);
  });
});
