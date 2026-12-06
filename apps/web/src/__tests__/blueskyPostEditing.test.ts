import { describe, expect, it } from "bun:test";
import { postEditEligibility, postEditHistory, retainedPostFacets } from "@/lib/blueskyPostEditing";
const now = Date.parse("2026-12-04T12:00:00Z");
const post = { $type: "app.bsky.feed.post" as const, text: "é link", createdAt: new Date(now - 60_000).toISOString() };
const account = new Date(now - 7 * 86400_000).toISOString();
describe("Mu post edit policy", () => {
  it("accepts only unedited recent posts from established accounts", () => {
    expect(postEditEligibility(post, account, now)).toBe(true);
    for (const candidate of [{ ...post, updatedAt: "" }, { ...post, createdAt: new Date(now + 1).toISOString() }, { ...post, createdAt: new Date(now - 300_001).toISOString() }]) expect(postEditEligibility(candidate, account, now)).toBe(false);
    expect(postEditEligibility(post, undefined, now)).toBe(false);
    expect(postEditEligibility(post, new Date(now - 7 * 86400_000 + 1).toISOString(), now)).toBe(false);
  });
  it("reads history without treating arbitrary custom fields as an edit", () => {
    expect(postEditHistory({ ...post, originalText: "before", updatedAt: "date" })).toEqual({ originalText: "before", updatedAt: "date" });
    expect(postEditHistory({ ...post, updatedAt: 1 })).toBeUndefined();
  });
  it("shifts UTF-8 custom link facets around edits and drops changed spans", () => {
    const facets = [{ index: { byteStart: 3, byteEnd: 7 }, features: [{ $type: "app.bsky.richtext.facet#link" as const, uri: "https://custom.test" }] }];
    expect(retainedPostFacets({ ...post, facets }, "hello é link")[0]?.index).toEqual({ byteStart: 9, byteEnd: 13 });
    expect(retainedPostFacets({ ...post, facets }, "é changed")).toEqual([]);
  });
});
