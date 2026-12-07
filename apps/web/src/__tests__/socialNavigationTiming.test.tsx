import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { startSocialNavigationTiming, useSocialNavigationTiming } from "@/hooks/useSocialNavigationTiming";

test("measures the Social shell and posts from the same navigation click", () => {
  const previous = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  const paint = () => {
    for (let frame = 0; frame < 2; frame++) frames.splice(0).forEach(callback => callback(performance.now()));
  };
  const names = ["socialwire.social.click-to-shell", "socialwire.social.click-to-posts"];
  const entries = (name: string) => performance.getEntriesByName(name, "measure");
  try {
    startSocialNavigationTiming();
    const hook = renderHook(({ ready }) => useSocialNavigationTiming(ready), { initialProps: { ready: false } });
    act(paint);
    expect(entries(names[0]!)).toHaveLength(1);
    expect(entries(names[1]!)).toHaveLength(0);
    hook.rerender({ ready: true });
    act(paint);
    expect(entries(names[1]!)[0]?.startTime).toBe(entries(names[0]!)[0]?.startTime);
    hook.unmount();
  } finally {
    globalThis.requestAnimationFrame = previous;
    globalThis.cancelAnimationFrame = previousCancel;
    names.forEach(name => performance.clearMeasures(name));
  }
});
