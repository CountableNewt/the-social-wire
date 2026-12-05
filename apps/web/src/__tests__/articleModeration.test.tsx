/* eslint-disable @next/next/no-img-element -- Verify covered publisher images do not mount before reveal. */
import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArticleModerationGate } from "@/components/shared/ArticleModerationGate";
import { ArticleModerationContext } from "@/contexts/ArticleModerationContext";
import { articleModeration } from "@/lib/articleModeration";

afterEach(cleanup);
test("article label preferences use the strictest recognized choice", () => {
  expect(articleModeration(["sexual"])).toBe("warn");
  expect(articleModeration(["ai-generated"])).toBe("show");
  expect(articleModeration(["sexual", "ai-generated"], { sexual: "show", "ai-generated": "hide" })).toBe("hide");
  expect(articleModeration(["unknown"], { sexual: "hide" })).toBe("show");
});
test("warning content mounts only after reveal and resets across articles and viewers", () => {
  const element = (identity: string, viewer = "one") => <ArticleModerationContext value={{ ready: true, viewer }}><ArticleModerationGate identity={identity} contentLabels={["sexual"]}><img src="https://example.com/private.jpg" alt="Covered Image" /></ArticleModerationGate></ArticleModerationContext>;
  const view = render(element("article-one"));
  expect(screen.queryByAltText("Covered Image")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show Content" }));
  expect(screen.getByAltText("Covered Image")).toBeTruthy();
  view.rerender(element("article-two"));
  expect(screen.queryByAltText("Covered Image")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show Content" }));
  view.rerender(element("article-two", "two"));
  expect(screen.queryByAltText("Covered Image")).toBeNull();
});
test("Hide and unavailable preferences do not render article content", () => {
  const view = render(<ArticleModerationContext value={{ ready: true, preferences: { sexual: "hide" } }}><ArticleModerationGate identity="article" contentLabels={["sexual"]}><p>Protected Article</p></ArticleModerationGate></ArticleModerationContext>);
  expect(screen.queryByText("Protected Article")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  view.rerender(<ArticleModerationContext value={{ ready: false }}><ArticleModerationGate identity="article" contentLabels={["sexual"]}><p>Protected Article</p></ArticleModerationGate></ArticleModerationContext>);
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByText("Protected Article")).toBeNull();
});
