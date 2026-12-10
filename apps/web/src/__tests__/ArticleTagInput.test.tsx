import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ArticleTagInput } from "@/components/Articles/ArticleTagInput";
import {
  appendArticleTags,
  consumeDelimitedArticleTags,
  normalizeArticleTags,
  splitArticleTagInput,
} from "@/lib/articles/articleTags";

afterEach(cleanup);

function ControlledArticleTagInput({
  initialTags = [],
  disabled = false,
}: {
  initialTags?: string[];
  disabled?: boolean;
}) {
  const [tags, setTags] = useState(initialTags);
  return (
    <div>
      <ArticleTagInput tags={tags} disabled={disabled} onChange={setTags} />
      <output data-testid="tags-json">{JSON.stringify(tags)}</output>
    </div>
  );
}

describe("articleTags helpers", () => {
  it("normalizes and deduplicates tags while preserving order and casing", () => {
    expect(normalizeArticleTags([" Apple ", "", "Technology", 42, "Apple", "HomeView"])).toEqual([
      "Apple",
      "Technology",
      "HomeView",
    ]);
  });

  it("splits tags on commas, tabs, spaces, and newlines", () => {
    expect(splitArticleTagInput("Apple, Technology\tHomeView Podcasts\nSwift\r\nDesign")).toEqual([
      "Apple",
      "Technology",
      "HomeView",
      "Podcasts",
      "Swift",
      "Design",
    ]);
  });

  it("consumes delimited tags and keeps trailing incomplete token as remainder", () => {
    expect(consumeDelimitedArticleTags("Apple")).toEqual({ committed: [], remainder: "Apple" });
    expect(consumeDelimitedArticleTags("Apple, ")).toEqual({ committed: ["Apple"], remainder: "" });
    expect(consumeDelimitedArticleTags("Apple Technology")).toEqual({
      committed: ["Apple"],
      remainder: "Technology",
    });
    expect(consumeDelimitedArticleTags("Apple\tTechnology\nHomeView")).toEqual({
      committed: ["Apple", "Technology"],
      remainder: "HomeView",
    });
  });

  it("appends unique tags without duplicating existing entries", () => {
    expect(appendArticleTags(["Apple", "Technology"], ["Technology", "HomeView"])).toEqual([
      "Apple",
      "Technology",
      "HomeView",
    ]);
  });
});

describe("ArticleTagInput", () => {
  it("renders theme-colored tag chips and creates new chips on comma, tab, space, and enter", () => {
    render(<ControlledArticleTagInput />);
    const input = screen.getByLabelText("Article Tags") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "Apple" } });
    fireEvent.keyDown(input, { key: "," });
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "Technology" } });
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "HomeView" } });
    fireEvent.keyDown(input, { key: " " });
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "Podcasts" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("");

    expect(screen.getByTestId("tags-json").textContent).toBe(
      JSON.stringify(["Apple", "Technology", "HomeView", "Podcasts"]),
    );

    for (const tag of ["Apple", "Technology", "HomeView", "Podcasts"]) {
      const chip = screen.getByText(tag).closest("[data-slot='article-tag-chip']");
      expect(chip).toBeTruthy();
      expect(chip?.className).toContain("bg-[var(--purple-surface)]");
      expect(chip?.className).toContain("border-[var(--purple-border)]");
      expect(chip?.className).toContain("text-[var(--purple-foreground)]");
    }
  });

  it("splits pasted text across commas, tabs, spaces, and newlines into chips", () => {
    render(<ControlledArticleTagInput initialTags={["Apple"]} />);
    const input = screen.getByLabelText("Article Tags") as HTMLInputElement;

    fireEvent.paste(input, {
      clipboardData: {
        getData: () => "Technology, HomeView\tSwift\nDesign Apple",
      },
    });

    expect(input.value).toBe("");
    expect(screen.getByTestId("tags-json").textContent).toBe(
      JSON.stringify(["Apple", "Technology", "HomeView", "Swift", "Design"]),
    );
  });

  it("allows Tab to move focus when the input is empty and commits pending text on blur", () => {
    render(<ControlledArticleTagInput />);
    const input = screen.getByLabelText("Article Tags") as HTMLInputElement;

    const emptyTab = createEvent.keyDown(input, { key: "Tab" });
    fireEvent(input, emptyTab);
    expect(emptyTab.defaultPrevented).toBe(false);

    fireEvent.change(input, { target: { value: "Swift" } });
    const filledTab = createEvent.keyDown(input, { key: "Tab" });
    fireEvent(input, filledTab);
    expect(filledTab.defaultPrevented).toBe(true);
    expect(screen.getByTestId("tags-json").textContent).toBe(JSON.stringify(["Swift"]));

    fireEvent.change(input, { target: { value: "Design" } });
    fireEvent.blur(input);
    expect(screen.getByTestId("tags-json").textContent).toBe(JSON.stringify(["Swift", "Design"]));
    expect(input.value).toBe("");
  });

  it("removes chips via the remove button or Backspace on an empty input", () => {
    render(<ControlledArticleTagInput initialTags={["Apple", "Technology", "HomeView"]} />);
    const input = screen.getByLabelText("Article Tags") as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "Remove Tag Technology" }));
    expect(screen.getByTestId("tags-json").textContent).toBe(JSON.stringify(["Apple", "HomeView"]));

    fireEvent.keyDown(input, { key: "Backspace" });
    expect(screen.getByTestId("tags-json").textContent).toBe(JSON.stringify(["Apple"]));
  });

  it("disables the input and chip remove buttons when disabled", () => {
    render(<ControlledArticleTagInput initialTags={["Apple"]} disabled />);
    const input = screen.getByLabelText("Article Tags") as HTMLInputElement;
    const removeButton = screen.getByRole("button", { name: "Remove Tag Apple" }) as HTMLButtonElement;

    expect(input.disabled).toBe(true);
    expect(removeButton.disabled).toBe(true);
  });
});
