import { expect, test } from "bun:test";
import { prepareArticleRecord } from "@/lib/anypub/prepareArticleRecord";

const date = "2099-01-01T12:00:00.000Z";
const document = {
  site: "at://did:plc:author/site.standard.publication/publication",
  title: "Scheduled Article",
  publishedAt: date,
  path: "/example",
};

test("retains previous document fields except those explicitly cleared", () => {
  expect(prepareArticleRecord(document, { description: "old", extra: true }, ["description"]))
    .toEqual({ ...document, $type: "site.standard.document", extra: true });
});

test.each([{ publishedAt: "2099-02-30T12:00:00Z" }, { site: document.site.replace(/publication$/, "..") }, { title: "é".repeat(501) }])("rejects invalid publication data %j", fields => {
  expect(() => prepareArticleRecord({ ...document, ...fields }, {}, [])).toThrow();
});

test.each(["/a/%2e%2e/b", "/%2fexample.com", "/foo%20bar", "/abc%", "/query%3fsecret"])("rejects unsafe decoded article path %s", path => {
  expect(() => prepareArticleRecord({ ...document, path }, {}, [])).toThrow();
});
