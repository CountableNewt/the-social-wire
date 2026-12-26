import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { usePodcastSettings } from "@/hooks/usePodcastSettings";
import * as Space from "@/lib/podcasts/spaceState";

const oauth = { did: "did:plc:audio" } as unknown as OAuthSession;
const saved = Space.normalizeSettings({ playbackRate: 135, skipSilence: true, queue: [{ showId: "show", episodeId: "next" }] });
const restore: (() => void)[] = [];

beforeEach(() => {
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: oauth, getOAuthSession: () => oauth } as unknown as ReturnType<typeof Auth.useAuth>);
  restore.push(() => auth.mockRestore());
});
afterEach(() => {
  cleanup();
  for (const undo of restore.splice(0)) undo();
});

test("early edits wait for the personal Space and preserve the saved queue and silence preference", async () => {
  const deferred = Promise.withResolvers<typeof saved>();
  const read = spyOn(Space, "readPodcastSettings").mockReturnValue(deferred.promise);
  const write = spyOn(Space, "writePodcastSettings").mockResolvedValue(saved);
  restore.push(() => read.mockRestore(), () => write.mockRestore());
  const { result } = renderHook(usePodcastSettings);
  act(() => result.current.persistSettings(previous => ({ ...previous, playbackRate: 175 })));
  expect(write).not.toHaveBeenCalled();
  await act(async () => { deferred.resolve(saved); });
  await waitFor(() => expect(result.current.settingsStatus).toBe("ready"));
  expect(write).toHaveBeenCalledWith(oauth, { ...saved, playbackRate: 175 });
});

test("a failed read never overwrites defaults and either sync failure can be retried", async () => {
  const read = spyOn(Space, "readPodcastSettings").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(saved);
  const write = spyOn(Space, "writePodcastSettings").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(saved);
  restore.push(() => read.mockRestore(), () => write.mockRestore());
  const { result } = renderHook(usePodcastSettings);
  await waitFor(() => expect(result.current.settingsStatus).toBe("unavailable"));
  act(() => result.current.persistSettings(previous => ({ ...previous, skipSilence: false })));
  expect(write).not.toHaveBeenCalled();
  act(() => result.current.retrySettings());
  await waitFor(() => expect(result.current.settingsStatus).toBe("unsaved"));
  act(() => result.current.retrySettings());
  await waitFor(() => expect(result.current.settingsStatus).toBe("ready"));
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith(oauth, { ...saved, skipSilence: false });
});
