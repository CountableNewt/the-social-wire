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

test("exposes every tool, preserves switch states while hidden, and disables edits during saves", () => {
  const setToolVisible = mock(() => {});
  const setToolsSectionVisible = mock(() => {});
  const controls = (showToolsSection: boolean, isPending: boolean) => <ToolsVisibilitySettings
    preferences={{ ...DEFAULT_FEED_DISPLAY_PREFERENCES, showToolsSection, hiddenTools: ["analytics"] }}
    isPending={isPending} setToolVisible={setToolVisible} setToolsSectionVisible={setToolsSectionVisible}
  />;
  const { rerender } = render(controls(true, false));
  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  for (const label of ["Content Calendar", "Livestream", "Delegated Accounts"]) {
    expect(screen.getByRole("switch", { name: "Show " + label })).toBeTruthy();
  }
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
});
