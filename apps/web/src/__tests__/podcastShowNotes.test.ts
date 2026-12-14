import { expect, test } from "bun:test";
import { formatPodcastNotes, podcastNotesExcerpt } from "@/lib/podcasts/showNotes";

function notes(value: string) {
  const container = document.createElement("div");
  container.innerHTML = formatPodcastNotes(value, 5400);
  return container;
}

test("RSS spaces and escaped non-breaking spaces render as ordinary spaces in notes and previews", () => {
  for (const space of ["&nbsp;", "&amp;nbsp;", "&#160;", "&#xA0;", "&amp;#160;", "\u00a0"]) {
    const text = `00:33${space}First topic`;
    expect(podcastNotesExcerpt(text)).toBe("00:33 First topic");
    expect(notes(text).textContent).toBe("00:33 First topic");
    expect(notes(`<p>${text}</p>`).textContent).toBe("00:33 First topic");
  }
});

test("timestamp runs form a seekable list between paragraphs, with inline times left in context", () => {
  const content = notes("Intro at 00:12\nMore here\n00:33&nbsp;First topic\n01:00:47&amp;nbsp;Second topic\nThanks!\n\nMore at https://example.org");
  expect([...content.children].map(child => child.tagName)).toEqual(["P", "OL", "P", "P"]);
  expect(content.querySelector("p > br")).toBeTruthy();
  expect([...content.querySelectorAll("li")].map(item => item.textContent)).toEqual(["00:33 First topic", "01:00:47 Second topic"]);
  expect([...content.querySelectorAll("li button")].map(button => button.getAttribute("data-podcast-timecode"))).toEqual(["33", "3647"]);
  expect(content.querySelector("a")?.href).toBe("https://example.org/");
});

test("keep publisher structure, formatting and links without allowing scripts or seeking into code", () => {
  const content = notes('<h2>Links</h2><ul><li><strong>See</strong> <a href="https://example.org">here</a></li></ul><p>00:10&nbsp;Start<br>02:15&nbsp;<em>Interview</em></p><script>unsafe()</script><a href="javascript:alert(1)">Bad</a><code>00:34</code><p>99:00 End</p>');
  expect(content.querySelector("h2")?.textContent).toBe("Links");
  expect(content.querySelector("ul li strong")?.textContent).toBe("See");
  expect(content.querySelector("ul li a")?.getAttribute("target")).toBe("_blank");
  expect(content.querySelector("ol li em")?.textContent).toBe("Interview");
  expect(content.querySelectorAll("button")).toHaveLength(2);
  expect(content.querySelector("script, a[href^='javascript:']")).toBeNull();
});
