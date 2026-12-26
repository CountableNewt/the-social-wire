import { afterEach, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ForgeStringBody } from "@/components/Social/ForgeEmbed/ForgeStringBody";
import type { ForgeStringEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";

afterEach(cleanup);

const data: ForgeStringEmbed = {
  kind: "string",
  provider: "tangled",
  href: "https://tangled.org/example.test/strings/example",
  uri: "at://did:plc:author/org.tangled.snippet.string/example",
  authorHandle: "example.test",
  authorDid: "did:plc:author",
  filename: "test.html",
  codePreview: ["line one", ""],
  rawCode: "line one\r\n\r\n  <b>plain text</b>",
  totalLines: 3,
  byteSize: 32,
};

it("expands the original code inline and collapses it without opening the post", () => {
  const openPost = mock(() => {});
  render(<div onClick={openPost}><ForgeStringBody data={data} /></div>);
  const toggle = screen.getByRole("button", { name: /Show Full String\s*\(1 more line\)/ });
  const code = document.getElementById(toggle.getAttribute("aria-controls")!)!.querySelector("code")!;
  expect(code.textContent).toBe("line one\n");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(code.textContent).toBe(data.rawCode);
  expect(code.querySelector("b")).toBeNull();
  expect(code.querySelector(".token.tag")).toBeTruthy();
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("link", { name: "Open String" }).getAttribute("href")).toBe(data.href);
  expect(screen.getByRole("button", { name: "Copy Code" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Collapse String" }));
  expect(code.textContent).toBe("line one\n");
  expect(openPost).not.toHaveBeenCalled();
});

it("resets expansion for another string and omits the control when the preview is complete", () => {
  const view = render(<ForgeStringBody data={data} />);
  fireEvent.click(screen.getByRole("button", { name: /Show Full String/ }));
  view.rerender(<ForgeStringBody data={{ ...data, uri: data.uri + "2" }} />);
  expect(screen.getByRole("button", { name: /Show Full String/ }).getAttribute("aria-expanded")).toBe("false");
  view.rerender(<ForgeStringBody data={{ ...data, codePreview: ["short"], rawCode: "short", totalLines: 1 }} />);
  expect(screen.queryByRole("button", { name: /Show Full String|Collapse String/ })).toBeNull();
});

it("colors the preview and expanded string using the original file extension", () => {
  const rawCode = "const view = <Widget />;\n// end\n";
  const { container } = render(<ForgeStringBody data={{ ...data, filename: "view.tsx", language: "TypeScript", codePreview: [rawCode.split("\n")[0]], rawCode }} />);
  expect(container.querySelector("code .token.keyword")?.textContent).toBe("const");
  expect(container.querySelector("code .token.tag")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Show Full String/ }));
  expect(container.querySelector("code .token.comment")?.textContent).toBe("// end");
  expect(container.querySelector("code")?.textContent).toBe(rawCode);
});
