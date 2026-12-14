import { afterEach, beforeAll, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolsVisibilitySettings } from "@/components/Account/ToolsVisibilitySettings";
import { DEFAULT_FEED_DISPLAY_PREFERENCES } from "@/lib/feedPreferences";

beforeAll(() => {
  for (const name of ["HTMLElement", "HTMLInputElement", "Element", "Node", "PointerEvent"] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
  }
});
afterEach(cleanup);

test("only exposes available tools, preserves switch states while hidden, and disables edits during saves", () => {
  const flag = process.env.NEXT_PUBLIC_ENABLE_POST_SCHEDULING;
  process.env.NEXT_PUBLIC_ENABLE_POST_SCHEDULING = "false";
  try {
    const setToolVisible = mock(() => {});
    const setToolsSectionVisible = mock(() => {});
    const controls = (showToolsSection: boolean, isPending: boolean) => <ToolsVisibilitySettings
      preferences={{ ...DEFAULT_FEED_DISPLAY_PREFERENCES, showToolsSection, hiddenTools: ["analytics"] }}
      isPending={isPending} setToolVisible={setToolVisible} setToolsSectionVisible={setToolsSectionVisible}
    />;
    const { rerender } = render(controls(true, false));
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(screen.queryByRole("switch", { name: "Show Content Calendar" })).toBeNull();
    const toggle = (name: string) => screen.getByRole("switch", { name });
    fireEvent.click(toggle("Show Analytics"));
    expect(setToolVisible).toHaveBeenCalledWith("analytics", true);
    fireEvent.click(toggle("Show Tools Section"));
    expect(setToolsSectionVisible).toHaveBeenCalledWith(false);
    rerender(controls(false, false));
    expect(toggle("Show Articles").getAttribute("aria-checked")).toBe("true");
    expect(toggle("Show Analytics").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle("Show Articles"));
    expect(setToolVisible).toHaveBeenCalledTimes(1);
    rerender(controls(true, true));
    fireEvent.click(toggle("Show Tools Section"));
    fireEvent.click(toggle("Show Articles"));
    expect(setToolsSectionVisible).toHaveBeenCalledTimes(1);
    expect(setToolVisible).toHaveBeenCalledTimes(1);
  } finally {
    if (flag === undefined) delete process.env.NEXT_PUBLIC_ENABLE_POST_SCHEDULING;
    else process.env.NEXT_PUBLIC_ENABLE_POST_SCHEDULING = flag;
  }
});
