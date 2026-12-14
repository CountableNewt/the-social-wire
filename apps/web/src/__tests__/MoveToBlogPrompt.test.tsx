import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as Sync from "@/lib/articles/articleDraftSync";
import { getArticleDraft, getArticleDraftAsset, listArticleDrafts } from "@/lib/articles/articleDraftStorage";
import { threadWordCount } from "@/lib/articles/threadArticleDraft";
import { MoveToBlogPrompt } from "@/components/Social/Composer/MoveToBlogPrompt";
import type { ThreadSegment } from "@/lib/blueskyThreadClient";

const ownerDid = "did:plc:writer";
const original = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
const restores: (() => void)[] = [];
beforeEach(() => Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() }));
afterEach(() => {
  cleanup();
  restores.splice(0).forEach(restore => restore());
  if (original) Object.defineProperty(globalThis, "indexedDB", original);
  else Reflect.deleteProperty(globalThis, "indexedDB");
});

function thread(words: number): ThreadSegment[] {
  return [{ id: "a", text: "hello ".repeat(150).trim() }, { id: "b", text: "world ".repeat(words - 150).trim() }];
}

function setup(segments = thread(301)) {
  let actor = { did: ownerDid };
  const push = mock(() => {});
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ getOAuthSession: () => actor } as unknown as ReturnType<typeof Auth.useAuth>);
  const router = spyOn(Navigation, "useRouter").mockReturnValue({ push } as unknown as ReturnType<typeof Navigation.useRouter>);
  const sync = spyOn(Sync, "syncArticleDraft").mockImplementation(({ viewerDid }, id) => getArticleDraft(viewerDid, id));
  restores.push(() => auth.mockRestore(), () => router.mockRestore(), () => sync.mockRestore());
  const clear = mock(async () => {});
  const checkpoint = mock(async () => {});
  const props = { ownerDid, segments, disabled: false, checkpoint, clear, setMoving: mock(() => {}), close: mock(() => {}) };
  const view = render(<MoveToBlogPrompt {...props} />);
  return { ...props, sync, push, switchAccount() { actor = { did: "did:plc:other" }; },
    update(next: ThreadSegment[]) { view.rerender(<MoveToBlogPrompt {...props} segments={next} />); } };
}

it("counts words across the thread and prompts above 300 only, with a dismissal", () => {
  expect(threadWordCount([{ text: "🌻 … " + "a".repeat(400) }])).toBe(1);
  const env = setup(thread(300));
  expect(screen.queryByText("Move to Blog")).toBeNull();
  env.update(thread(301));
  expect(screen.getByText(/301 words/)).toBeTruthy();
  fireEvent.click(screen.getByText("Keep Writing Thread"));
  env.update(thread(305));
  expect(screen.queryByText("Move to Blog")).toBeNull();
  expect(env.checkpoint).not.toHaveBeenCalled();
});

it("reuses the same article after a sync failure and removes the original only on success", async () => {
  const env = setup();
  env.sync.mockRejectedValueOnce(new Error("offline"));
  const button = screen.getByText("Move to Blog");
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(env.clear).not.toHaveBeenCalled();
  expect(env.push).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(env.push).toHaveBeenCalledTimes(1));
  const drafts = await listArticleDrafts(ownerDid);
  expect(drafts).toHaveLength(1);
  expect(drafts[0].markdown).toBe(env.segments.map(part => part.text).join("\n\n"));
  expect(env.push).toHaveBeenCalledWith(`/articles?draft=${drafts[0].id}`);
  expect(env.clear).toHaveBeenCalledTimes(1);
});

it("moves photo bytes and alt text while keeping a thread with any unavailable media", async () => {
  const segments = thread(301);
  const blob = new Blob(["picture"], { type: "image/png" });
  segments[0].media = { kind: "photos", photos: [{ id: "p", alt: "A garden", status: "ready", original: blob, blob, width: 10, height: 12, name: "garden.png" }] };
  segments[1].unavailableDraftMedia = true;
  const env = setup(segments);
  fireEvent.click(screen.getByText("Move to Blog"));
  await waitFor(() => expect(env.close).toHaveBeenCalledTimes(1));
  const [draft] = await listArticleDrafts(ownerDid);
  const asset = draft.assets![0];
  expect(asset.alt).toBe("A garden");
  expect(draft.markdown).toContain(`article-asset://${asset.id}`);
  expect(await (await getArticleDraftAsset(ownerDid, draft.id, asset.id))?.text()).toBe("picture");
  expect(env.clear).not.toHaveBeenCalled();
});

it("ignores late completion after an account switch", async () => {
  const env = setup();
  env.sync.mockImplementationOnce(async (_, id) => { env.switchAccount(); return getArticleDraft(ownerDid, id); });
  await act(async () => fireEvent.click(screen.getByText("Move to Blog")));
  await screen.findByRole("alert");
  expect(env.clear).not.toHaveBeenCalled();
  expect(env.push).not.toHaveBeenCalled();
});

it("keeps newer thread edits made while syncing the article", async () => {
  const env = setup();
  env.sync.mockImplementationOnce(async (_, id) => {
    env.update(thread(310));
    return getArticleDraft(ownerDid, id);
  });
  fireEvent.click(screen.getByText("Move to Blog"));
  await screen.findByRole("alert");
  expect(env.clear).not.toHaveBeenCalled();
  expect(env.push).not.toHaveBeenCalled();
});

it("preserves a social draft containing a native record embed", async () => {
  const segments = thread(301);
  segments[0].nativeDraftPost = { text: segments[0].text, embedRecords: [{ record: { uri: "at://did:plc:example/app.bsky.feed.post/123", cid: "example" } }] };
  const env = setup(segments);
  fireEvent.click(screen.getByText("Move to Blog"));
  await waitFor(() => expect(env.close).toHaveBeenCalledTimes(1));
  expect(env.clear).not.toHaveBeenCalled();
});
