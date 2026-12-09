import { ArticleModerationContext } from "@/contexts/ArticleModerationContext";
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseStandardSiteEmbed, type StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";
import { contrastRatio, resolvePublicationFont, resolveStandardSiteCardTheme } from "@/lib/standardSiteTheme";
import { StandardSiteArticleCard } from "@/components/Social/StandardSiteArticleCard";

const metadata: StandardSiteEmbed = {
  documentUri: "at://did:plc:qtapiembzpxlzsiagnc7eyy3/site.standard.document/3mdvrts2y7s25",
  publicationUri: "at://did:plc:qtapiembzpxlzsiagnc7eyy3/site.standard.publication/3m6apyszppk23",
  publicationName: "Babesky Blog", publicationUrl: "https://babesky.leaflet.pub",
  articleUrl: "https://babesky.leaflet.pub/3mdvrts2y7s25",
  title: "Lifestyles of the Burntout and Struggling", authorDid: "did:plc:qtapiembzpxlzsiagnc7eyy3", description: "Article summary",
};

describe("Standard.site Social article card", () => {
  it("accepts the shared verified document/publication contract", () => {
    expect(parseStandardSiteEmbed(metadata)).toEqual(metadata);
  });
  it("rejects missing identities, wrong collections and unsafe destinations", () => {
    for (const patch of [
      { documentUri: metadata.publicationUri }, { publicationUri: metadata.documentUri },
      { articleUrl: "javascript:alert(1)" }, { publicationUrl: "https://user:pass@evil.test" },
      { title: null }, { authorDid: undefined }, { description: {} },
    ]) expect(parseStandardSiteEmbed({ ...metadata, ...patch })).toBeNull();
  });
  it("keeps article and publication destinations distinct and actions outside links", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<StandardSiteArticleCard metadata={metadata} thumb="https://example.com/cover.jpg" headerActions={<button type="button">Subscribe</button>} footerActions={<button type="button">Recommend</button>} />);
    const links = [...root.querySelectorAll("a")];
    expect(links.find(link => link.textContent === "Open Article")?.getAttribute("href")).toBe(metadata.articleUrl);
    expect(links.find(link => link.textContent === "View Publication")?.getAttribute("href")).toBe(metadata.publicationUrl);
    expect(root.textContent).toContain(metadata.publicationName);
    expect(root.textContent).toContain(metadata.title);
    for (const button of root.querySelectorAll("button")) expect(button.closest("a")).toBeNull();
    for (const link of links) expect(link.rel).toBe("noopener noreferrer");
  });
  it("shows the publication icon beside the publication name and drops unsafe icons", () => {
    const iconUrl = "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Aqtapiembzpxlzsiagnc7eyy3&cid=bafkicon";
    const withIcon = parseStandardSiteEmbed({ ...metadata, publicationIconUrl: iconUrl });
    expect(withIcon?.publicationIconUrl).toBe(iconUrl);
    expect(parseStandardSiteEmbed({ ...metadata, publicationIconUrl: "http://pds.example/icon.png" })).not.toHaveProperty("publicationIconUrl");
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<StandardSiteArticleCard metadata={withIcon!} />);
    const publication = [...root.querySelectorAll("a")].find(link => link.textContent === metadata.publicationName);
    expect(publication?.querySelector("img")?.getAttribute("src")).toBe(iconUrl);
    expect(publication?.querySelector("svg")).toBeNull();
  });
  it("displays canonical publisher labels without hiding previews or changing article actions", () => {
    const labelled = parseStandardSiteEmbed({ ...metadata, contentLabels: ["sexual", "ai-generated", "unknown", "sexual"] });
    expect(labelled?.contentLabels).toEqual(["ai-generated", "sexual"]);
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<ArticleModerationContext value={{ready:true,preferences:{sexual:"show"}}}><StandardSiteArticleCard metadata={labelled!} thumb="https://example.com/cover.jpg" /></ArticleModerationContext>);
    expect(root.textContent).toContain("AI"); expect(root.textContent).toContain("NSFW");
    expect(root.textContent).toContain(metadata.title); expect(root.textContent).toContain(metadata.description!);
    expect(root.querySelector("img")?.getAttribute("src")).toBe("https://example.com/cover.jpg");
    expect([...root.querySelectorAll("a")].some(link => link.getAttribute("href") === metadata.articleUrl)).toBe(true);
    expect(root.querySelectorAll("button,[tabindex],[role]")).toHaveLength(0);
    expect(parseStandardSiteEmbed({ ...metadata, contentLabels: ["nsfw"] })).not.toHaveProperty("contentLabels");
  });
  it("parses publication theme colors and fonts while dropping invalid values", () => {
    const themed = parseStandardSiteEmbed({
      ...metadata,
      theme: {
        background: "#FAF4EA",
        foreground: "#231914",
        accent: "#C8461B",
        accentForeground: "#FFFFFF",
        headingFont: "Lora",
        bodyFont: "Source Sans 3",
      },
    });
    expect(themed?.theme).toEqual({
      background: "#faf4ea",
      foreground: "#231914",
      accent: "#c8461b",
      accentForeground: "#ffffff",
      headingFont: "Lora",
      bodyFont: "Source Sans 3",
    });

    const partial = parseStandardSiteEmbed({
      ...metadata,
      theme: {
        background: "rgb(255,0,0)",
        accent: "#2563eb",
        headingFont: "Lora; url(evil)",
        bodyFont: "Atkinson Hyperlegible Next",
      },
    });
    expect(partial?.theme).toEqual({
      accent: "#2563eb",
      bodyFont: "Atkinson Hyperlegible Next",
    });
  });
  it("applies publication theme colors and allowlisted fonts with contrast guard and user-font fallback", () => {
    const resolved = resolveStandardSiteCardTheme({
      background: "#faf4ea",
      foreground: "#f5efe6", // unreadable low contrast on cream -> replaced automatically
      accent: "#c8461b",
      accentForeground: "#c2410c", // low contrast on terracotta -> replaced automatically
      headingFont: "Lora",
      bodyFont: "Unknown Custom Font",
    });
    const style = resolved.style as Record<string, string>;
    expect(style["--stansite-bg"]).toBe("#faf4ea");
    expect(contrastRatio("#faf4ea", style["--stansite-fg"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#c8461b", style["--stansite-accent-fg"])).toBeGreaterThanOrEqual(4.5);
    expect(style["--stansite-heading-font"]).toContain("Lora");
    expect(style["--stansite-body-font"]).toBe("var(--app-font-family)");
    expect(resolved.googleFamilies).toEqual(["Lora:wght@400;600;700"]);
    expect(resolvePublicationFont("Source Sans 3")?.googleFamily).toBe("Source+Sans+3:wght@400;600;700");

    const fallback = resolveStandardSiteCardTheme(undefined).style as Record<string, string>;
    expect(fallback["--stansite-bg"]).toBe("var(--card)");
    expect(fallback["--stansite-accent"]).toBe("var(--primary)");
    expect(fallback["--stansite-heading-font"]).toBe("var(--app-font-family)");
    expect(fallback["--stansite-body-font"]).toBe("var(--app-font-family)");
  });
  it("omits unsafe thumbnail URLs and escapes publisher text", () => {
    const html = renderToStaticMarkup(<StandardSiteArticleCard metadata={{ ...metadata, title: "<script>bad()</script>" }} thumb="javascript:alert(1)" />);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
  });
});

describe("article actions", () => {
  it("uses freshly loaded records and deletes all matching duplicates only", async () => {
    const { performStandardSiteArticleAction } = await import("@/lib/standardSiteEmbedActions");
    const calls: string[] = [];
    await performStandardSiteArticleAction({
      kind: "recommendation", metadata, remove: true, assertSession: () => {},
      readViewer: async () => ({ subscriptions: [], recommendations: [
        { uri: "first", value: { document: metadata.documentUri } },
        { uri: "second", value: { document: metadata.documentUri } },
        { uri: "other", value: { document: "other" } },
      ] }),
      subscribe: async () => { calls.push("subscribe"); }, unsubscribe: async () => { calls.push("unsubscribe"); },
      recommend: async () => { calls.push("create"); }, unrecommend: async uri => { calls.push(uri); },
    });
    expect(calls).toEqual(["first", "second"]);
  });
  it("does not write after an account change during the viewer read", async () => {
    const { performStandardSiteArticleAction } = await import("@/lib/standardSiteEmbedActions");
    let active = true;
    let writes = 0;
    const write = async () => { writes += 1; };
    await expect(performStandardSiteArticleAction({
      kind: "subscription", metadata, remove: false,
      assertSession: () => { if (!active) throw new Error("Account changed"); },
      readViewer: async () => { active = false; return { subscriptions: [], recommendations: [] }; },
      subscribe: write, unsubscribe: write, recommend: write, unrecommend: write,
    })).rejects.toThrow("Account changed");
    expect(writes).toBe(0);
  });
});

it("preserves Subscribe intent when another surface already subscribed", async () => {
  const { performStandardSiteArticleAction } = await import("@/lib/standardSiteEmbedActions");
  let writes = 0;
  const write = async () => { writes += 1; };
  await performStandardSiteArticleAction({
    kind: "subscription", metadata, remove: false, assertSession: () => {},
    readViewer: async () => ({ subscriptions: [{ uri: "existing", value: { publication: metadata.publicationUri } }], recommendations: [] }),
    subscribe: write, unsubscribe: write, recommend: write, unrecommend: write,
  });
  expect(writes).toBe(0);
});
