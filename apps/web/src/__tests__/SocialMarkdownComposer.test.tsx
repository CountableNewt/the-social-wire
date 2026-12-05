import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { SocialMarkdownComposer } from "@/components/Social/SocialMarkdownComposer";

const globals = ["requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"] as const;
const descriptors = globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
 Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) });
 Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: clearTimeout });
 Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: window.getComputedStyle.bind(window) });
});
afterEach(cleanup);
afterAll(() => { for (const [name, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } });
const source = "# Post Heading\n\n\\*literal stars\\* and **bold** plus *emphasis* with `inline *code*`.\n\n```js\nconst marker = '*';\n```\n\n[Read More](https://example.com/article)\n";
function Fixture({ disabled = false, value = source }: { disabled?: boolean; value?: string }) {
 const [text, setText] = useState(value);
 return <SocialMarkdownComposer value={text} onChange={setText} disabled={disabled} />;
}
test("source mode is the default and mode roundtrips preserve escaped stars, code, and whitespace", () => {
 render(<Fixture />);
 expect(screen.getByRole("button", { name: "Markdown" }).getAttribute("aria-pressed")).toBe("true");
 expect((screen.getByRole("textbox", { name: "Post Text" }) as HTMLTextAreaElement).value).toBe(source);
 fireEvent.click(screen.getByRole("button", { name: "Editor" }));
 expect(screen.getByLabelText("Post Text Editor")).toBeTruthy();
 expect(screen.getByRole("heading", { name: "Post Heading" })).toBeTruthy();
 fireEvent.click(screen.getByRole("button", { name: "Post Viewer" }));
 const preview = screen.getByLabelText("Post Preview");
 expect(preview.querySelector("strong")?.textContent).toBe("bold");
 expect(preview.querySelector("em")?.textContent).toBe("emphasis");
 expect(preview.textContent).toContain("*literal stars*");
 expect(preview.textContent).not.toContain("\\*literal stars\\*");
 expect([...preview.querySelectorAll("code")].some(code => code.textContent === "inline *code*")).toBe(true);
 fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
 expect((screen.getByRole("textbox", { name: "Post Text" }) as HTMLTextAreaElement).value).toBe(source);
});
test("source changes reach the visual editor and return unchanged after viewing", () => {
 render(<Fixture value="Initial Post" />);
 const edited = source.replace("Post Heading", "Updated Heading");
 fireEvent.change(screen.getByRole("textbox", { name: "Post Text" }), { target: { value: edited } });
 fireEvent.click(screen.getByRole("button", { name: "Editor" }));
 expect(screen.getByRole("heading", { name: "Updated Heading" })).toBeTruthy();
 fireEvent.click(screen.getByRole("button", { name: "Post Viewer" }));
 expect(within(screen.getByLabelText("Post Preview")).getByRole("link", { name: "Read More" }).getAttribute("href")).toBe("https://example.com/article");
 fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
 expect((screen.getByRole("textbox", { name: "Post Text" }) as HTMLTextAreaElement).value).toBe(edited);
});
test("pending publication disables source edits and every mode switch", () => {
 const view = render(<Fixture />);
 view.rerender(<Fixture disabled />);
 expect((screen.getByRole("textbox", { name: "Post Text" }) as HTMLTextAreaElement).disabled).toBe(true);
 for (const name of ["Editor", "Markdown", "Post Viewer"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole("button", { name: "Editor" }));
 expect(screen.getByRole("textbox", { name: "Post Text" })).toBeTruthy();
});
test("pending publication fences the already-open visual editor", () => {
 const view = render(<Fixture />);
 fireEvent.click(screen.getByRole("button", { name: "Editor" }));
 view.rerender(<Fixture disabled />);
 expect(screen.getByLabelText("Post Text Editor").hasAttribute("inert")).toBe(true);
 for (const name of ["Editor", "Markdown", "Post Viewer"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
});
