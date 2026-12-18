import { expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { ArticleRowContent } from "@/components/EntryList/ArticleRowContent";

test("article rows retain the publication chip's theme colors", () => {
  const html = renderToStaticMarkup(
    <ArticleRowContent title="Story" publication={{ name: "TechCrunch", faviconUrl: "https://example.org/icon.png" }} />,
  );
  const chip = new JSDOM(html).window.document.querySelector(".rounded-full.max-w-\\[12rem\\]");
  expect(chip?.className).toContain("bg-primary/10");
  expect(chip?.className).toContain("border-[var(--purple-border)]");
  expect(chip?.className).toContain("text-[var(--purple-foreground)]");
});
