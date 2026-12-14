import type { AppBskyFeedPost, AppBskyRichtextFacet } from "@atproto/api";
import { socialHttpsUrl } from "./socialUrls";

/** Bridgy Fed includes the original HTML alongside a shortened Bluesky record.
 * Only text and verified HTTPS links leave this inert template. Its contents
 * never enter the document and cannot load remote images or run scripts. */
export function bridgedPostRecord(record: AppBskyFeedPost.Record): AppBskyFeedPost.Record {
  if (typeof document === "undefined" || !/\[(?:…|\.\.\.)\]$/.test(record.text)) return record;
  const { bridgyOriginalText, bridgyOriginalUrl } = record as AppBskyFeedPost.Record & {
    bridgyOriginalText?: unknown;
    bridgyOriginalUrl?: unknown;
  };
  if (typeof bridgyOriginalText !== "string" || !socialHttpsUrl(bridgyOriginalUrl)) return record;
  const prefix = record.text.replace(/\s*\[(?:…|\.\.\.)\]$/, "");
  if (!prefix) return record;

  const template = document.createElement("template");
  template.innerHTML = bridgyOriginalText;
  const encoder = new TextEncoder();
  const prefixBytes = encoder.encode(prefix).length;
  const facets = record.facets?.filter(facet => facet.index.byteEnd <= prefixBytes) ?? [];
  let text = "";
  let bytes = 0;
  function append(value: string) {
    text += value;
    bytes += encoder.encode(value).length;
  }
  function paragraph() {
    if (text && !text.endsWith("\n\n")) append(text.endsWith("\n") ? "\n" : "\n\n");
  }
  function visit(node: Node) {
    if (node.nodeType === 3) return append(node.textContent ?? "");
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.matches("script,style,iframe,object,template,svg,math,[hidden],.invisible")) return;
    if (element.localName === "br") return append("\n");
    const block = element.matches("p,blockquote,div,li,pre,h1,h2,h3,h4,h5,h6");
    if (block) paragraph();
    const byteStart = bytes;
    for (const child of element.childNodes) visit(child);
    // Keep the native mention and link facets on the unchanged preview.
    if (element.localName === "a" && byteStart >= prefixBytes && bytes > byteStart) {
      const uri = socialHttpsUrl(element.getAttribute("href"));
      if (uri) facets.push({
        index: { byteStart, byteEnd: bytes },
        features: [{ $type: "app.bsky.richtext.facet#link", uri }],
      } satisfies AppBskyRichtextFacet.Main);
    }
    if (block) paragraph();
  }
  for (const child of template.content.childNodes) visit(child);
  text = text.trimEnd();
  if (!text.startsWith(prefix) || text.length <= prefix.length) return record;
  return { ...record, text, facets };
}
