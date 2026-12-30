import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  cleanEuroskyTopic,
  encodeEuroskyTopicTag,
  EUROSKY_TOPIC_TAG_PREFIX,
  euroskyTopicKey,
  euroskyTopicOfPostRecord,
  euroskyTopicTagFor,
  mergeEuroskyTopicTag,
  parseEuroskyTopicTag,
  socialTopicHref,
} from "@/lib/euroskyTopics/topicTag";
import {
  chosenTopicDraft,
  firstPostHashtag,
  followFirstPostHashtag,
  NEW_EUROSKY_TOPIC_DRAFT,
  withKnownTopicSpelling,
  withStartingTopic,
} from "@/lib/euroskyTopics/topicDraft";
import {
  getEuroskyTopic,
  getEuroskyTopicOfFeed,
  getEuroskyTopicTrends,
  searchEuroskyTopicQuery,
  searchEuroskyTopics,
} from "@/lib/euroskyTopics/topicsClient";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("euroskyTopics tag helpers", () => {
  it("cleans topics and computes matching keys across spellings", () => {
    expect(cleanEuroskyTopic("  #Photo\t of\n the   Day  ")).toBe("Photo of the Day");
    expect(cleanEuroskyTopic("###Formula 1")).toBe("Formula 1");
    expect(euroskyTopicKey("Photo of the Day")).toBe("photooftheday");
    expect(euroskyTopicKey("#PhotoOfTheDay")).toBe("photooftheday");
    expect(euroskyTopicKey("Women's Health")).toBe("womenshealth");
    expect(euroskyTopicKey("Industry 4.0")).toBe("industry40");
  });

  it("preserves emoji ZWJ sequences while stripping invisible format chars", () => {
    const family = "👩\u200D👩\u200D👧";
    expect(cleanEuroskyTopic(`\u200B${family}\u200E`)).toBe(family);
  });

  it("parses root post topic tags and ignores replies", () => {
    expect(parseEuroskyTopicTag(`${EUROSKY_TOPIC_TAG_PREFIX}Photo of the Day`)).toEqual({
      display: "Photo of the Day",
      key: "photooftheday",
    });
    expect(parseEuroskyTopicTag("ordinary-tag")).toBeNull();
    expect(euroskyTopicOfPostRecord({
      tags: ["other", `${EUROSKY_TOPIC_TAG_PREFIX}Formula 1`, `${EUROSKY_TOPIC_TAG_PREFIX}Second`],
    })).toEqual({ display: "Formula 1", key: "formula1" });
    expect(euroskyTopicOfPostRecord({
      tags: [`${EUROSKY_TOPIC_TAG_PREFIX}Formula 1`],
      reply: { root: { uri: "at://did:plc:abc/app.bsky.feed.post/1", cid: "cid1" } },
    })).toBeNull();
  });

  it("encodes, truncates, and merges topic tags without clobbering unrelated tags", () => {
    expect(encodeEuroskyTopicTag("  #Women's Health  ")).toBe("social.eurosky.topic:Women's Health");
    expect(() => encodeEuroskyTopicTag("   ###   ")).toThrow();
    const longTopic = "a".repeat(50);
    expect(() => encodeEuroskyTopicTag(longTopic)).toThrow();
    expect(euroskyTopicTagFor(longTopic)).toBe(`${EUROSKY_TOPIC_TAG_PREFIX}${"a".repeat(40)}`);

    expect(mergeEuroskyTopicTag(["custom", `${EUROSKY_TOPIC_TAG_PREFIX}Old`], "New Topic")).toEqual([
      "custom",
      `${EUROSKY_TOPIC_TAG_PREFIX}New Topic`,
    ]);
    expect(mergeEuroskyTopicTag(["custom"], undefined)).toEqual(["custom"]);
    expect(socialTopicHref("Photo of the Day")).toBe("/social/topic?topic=Photo+of+the+Day");
  });
});

describe("euroskyTopics draft helpers", () => {
  it("follows first hashtag, ignores cashtags, and upgrades to known spelling", () => {
    expect(firstPostHashtag("Watching $AAPL and #PhotoOfTheDay today")).toBe("PhotoOfTheDay");
    expect(firstPostHashtag("Only $NVDA here")).toBeUndefined();

    let draft = followFirstPostHashtag(NEW_EUROSKY_TOPIC_DRAFT, "Sunset #PhotoOfTheDay");
    expect(draft).toEqual({ value: "PhotoOfTheDay", followsHashtag: true });

    draft = withKnownTopicSpelling(draft, "Photo of the Day");
    expect(draft).toEqual({ value: "Photo of the Day", followsHashtag: true });

    // Keeping same key hashtag preserves known spelling
    draft = followFirstPostHashtag(draft, "Sunset #PhotoOfTheDay!");
    expect(draft).toEqual({ value: "Photo of the Day", followsHashtag: true });

    // Explicitly chosen topic stops following hashtags
    const chosen = chosenTopicDraft("Formula 1");
    expect(followFirstPostHashtag(chosen, "#OtherTag")).toEqual(chosen);

    // Starting topic seeds only while still following hashtags
    expect(withStartingTopic(NEW_EUROSKY_TOPIC_DRAFT, "Photography")).toEqual({
      value: "Photography",
      followsHashtag: false,
    });
    expect(withStartingTopic(chosen, "Photography")).toEqual(chosen);
  });
});

describe("euroskyTopics HTTP client", () => {
  it("fetches trends, searches topics, and handles TopicNotFound", async () => {
    expect(searchEuroskyTopicQuery("   !!!   ")).toBeUndefined();
    expect(searchEuroskyTopicQuery("  photo  ")).toBe("photo");

    const urls: string[] = [];
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url.includes("social.eurosky.topic.getTrends")) {
        return new Response(JSON.stringify({
          lang: "en",
          trends: [{
            topic: "photography",
            displayName: "Photography",
            postCount: 42,
            authorCount: 19,
            startedAt: "2026-12-29T12:00:00.000Z",
            status: "hot",
            link: "/search?q=Photography",
          }],
        }), { status: 200 });
      }
      if (url.includes("social.eurosky.topic.searchTopics")) {
        return new Response(JSON.stringify({
          topics: [{
            topic: "photography",
            displayName: "Photography",
            tag: "social.eurosky.topic:Photography",
            postCount: 500,
            authorCount: 120,
            topicPostCount: 30,
          }],
        }), { status: 200 });
      }
      if (url.includes("social.eurosky.topic.getTopic")) {
        return new Response(JSON.stringify({ error: "TopicNotFound", message: "missing" }), { status: 400 });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const trends = await getEuroskyTopicTrends({ limit: 5 });
    expect(trends.lang).toBe("en");
    expect(trends.trends[0]?.displayName).toBe("Photography");

    const searched = await searchEuroskyTopics("photo", 5);
    expect(searched).toHaveLength(1);
    expect(searched[0]?.topic).toBe("photography");

    expect(await getEuroskyTopic("unknown-topic")).toBeNull();
    expect(await getEuroskyTopicOfFeed("at://did:plc:abc/app.bsky.feed.generator/t-123")).toBeNull();
    expect(await getEuroskyTopicOfFeed("at://did:plc:abc/app.bsky.graph.list/123")).toBeNull();
    expect(urls.some(url => url.includes("/xrpc/social.eurosky.topic.getTrends"))).toBe(true);
    expect(urls.some(url => url.includes("/xrpc/social.eurosky.topic.searchTopics"))).toBe(true);
  });
});
