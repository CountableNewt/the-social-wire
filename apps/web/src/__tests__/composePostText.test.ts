import { expect, it } from "bun:test";
import { compilePostText } from "@/lib/composePostText";
import { postTextLength } from "@/lib/blueskyComposeClient";
import { composeLinkUrl } from "@/lib/blueskyExternalEmbed";

it("preserves Markdown hypertext and creates native UTF-8 facets over its label source", () => {
  const source = "🌎 [**XBOX Labs**](labs.xbox.com) and [café](https://example.com/a_(b)) #news";
  const { text, facets } = compilePostText(source);
  expect(text).toBe(source);
  const decoder = new TextDecoder();
  const encoded = new TextEncoder().encode(text);
  expect(facets.map(facet => decoder.decode(encoded.slice(facet.index.byteStart, facet.index.byteEnd)))).toEqual(["XBOX Labs", "café", "#news"]);
  expect(facets[0]?.features).toEqual([{ $type: "app.bsky.richtext.facet#link", uri: "https://labs.xbox.com/" }]);
  expect(composeLinkUrl("[XBOX Labs](labs.xbox.com)")).toBe("https://labs.xbox.com/");
});

it("preserves all Markdown source including blocks, escapes and incomplete syntax", () => {
  for (const source of ["## Heading\n\n- **One**\n- *Two*\n\n> A [link](https://example.com)\n\n```js\nconst x = 1;\n```\nEnd", "  plain text\n\n", String.raw`\*literal\* *italic* **bold**`, "[unfinished](https://example.com", String.raw`\[label](https://example.com)`]) expect(compilePostText(source).text).toBe(source);
});

it("protects code, unsafe links and explicit labels from automatic facets", () => {
  const source = "`@alice.test https://code.test #code` [@bob.test](https://target.test) [bad](javascript:alert(1))";
  const compiled = compilePostText(source);
  expect(compiled.text).toBe(source);
  expect(compiled.facets).toHaveLength(1);
  expect(compiled.detectionText.trim()).toBe("");
  expect(compilePostText("[empty]() [credentials](https://user:pass@example.com)").facets).toEqual([]);
  expect(compilePostText("```\n@alice.test #hidden https://code.test\n```").facets).toEqual([]);
});

it("counts the complete published source including Markdown markers and destinations", () => {
  const source = `[${"é".repeat(300)}](https://example.com/${"x".repeat(500)})`;
  expect(postTextLength(source)).toEqual({ graphemes: [...source].length, bytes: new TextEncoder().encode(source).length });
  expect(compilePostText("[](https://example.com)").text).toBe("[](https://example.com)");
});

it("preserves literal URL punctuation instead of treating it as emphasis", () => {
  const text = "https://example.com/a*b*c https://example.com/a_b_c";
  expect(compilePostText(text).text).toBe(text);
  expect(compilePostText(text).facets).toHaveLength(2);
});
