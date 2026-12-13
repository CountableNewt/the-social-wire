import { expect, it } from "bun:test";
import { editorFacetRanges } from "@/lib/editorFacetRanges";

function highlighted(text: string) {
  return editorFacetRanges(text).map(([start, end]) => text.slice(start, end));
}

it("colors draft handles, tags, links and cashtags after multibyte text", () => {
  expect(highlighted("🌻 @sam.test https://example.org #topic $ABC")).toEqual(
    ["@sam.test", "https://example.org", "#topic", "$ABC"]);
});

it("keeps source offsets intact around code and Markdown link destinations", () => {
  expect(highlighted("`#skip` [Title](https://example.org)\n\n~~~\n@sam.test\n~~~\n\n#end"))
    .toEqual(["Title", "#end"]);
});
