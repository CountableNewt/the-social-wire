import { expect, it } from "bun:test";
import { parseChapter, parseShow } from "@/lib/podcasts/catalogClient";

it("keeps private podcast credits and drops malformed roles and unsafe host links", () => {
  const show = parseShow({
    id: "private-podcast:show:fixture", title: "Radio", sourceKind: "private-rss", visibility: "private",
    hosts: [
      { name: "Pat", role: "host", imageUrl: "https://images.example/host.jpg", url: "https://pat.example" },
      { name: "Studio", role: "author" },
      { name: "Guest", role: {}, imageUrl: "https://user:pass@images.example/guest.jpg", url: "javascript:invalid" },
      { name: " " },
    ],
  });
  expect(show?.hosts).toEqual([
    { name: "Pat", role: "host", imageUrl: "https://images.example/host.jpg", url: "https://pat.example" },
    { name: "Studio", role: "author" },
    { name: "Guest" },
  ]);
});

it("keeps chapter artwork and links only for HTTPS publisher resources", () => {
  const chapter = { startSeconds: 12.5, title: "Break" };
  const valid = { ...chapter, artworkUrl: "https://images.example/chapter.jpg", url: "https://radio.example/break" };
  expect(parseChapter(valid)).toEqual(valid);
  expect(parseChapter({ ...chapter, artworkUrl: "data:text/html,invalid", url: "not a url" })).toEqual(chapter);
});
