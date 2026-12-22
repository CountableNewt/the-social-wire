import type { AppBskyFeedPost, AppBskyRichtextFacet } from "@atproto/api";
import { socialHttpsUrl } from "./socialUrls";

function normalizePreviewComparison(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function stripAskHeader(preview: string, full: string): { preview: string; full: string } {
  const previewMatch = /^[^\n]+?\basked:\s+/i.exec(preview);
  const fullMatch = /^[^\n]+?\basked\s+/i.exec(full);
  if (!previewMatch || !fullMatch) return { preview, full };
  return {
    preview: preview.slice(previewMatch[0].length),
    full: full.slice(fullMatch[0].length),
  };
}

/** Bridgy Fed (`bridgyOriginalText` + `bridgyOriginalUrl`) and Wafrn (`fullText`
 * + `fediverseId`) include the complete HTML alongside a shortened Bluesky record.
 * Only text and verified HTTPS links leave this inert template. Its contents
 * never enter the document and cannot load remote images or run scripts. */
export function bridgedPostRecord(record: AppBskyFeedPost.Record): AppBskyFeedPost.Record {
  if (typeof document === "undefined" || !/\[(?:…|\.\.\.)\]$/.test(record.text)) return record;
  const extended = record as AppBskyFeedPost.Record & {
    bridgyOriginalText?: unknown;
    bridgyOriginalUrl?: unknown;
    fullText?: unknown;
    fediverseId?: unknown;
    originalText?: unknown;
    updatedAt?: unknown;
  };
  if (typeof extended.updatedAt === "string" && typeof extended.originalText === "string") return record;
  const originalHtml =
    typeof extended.bridgyOriginalText === "string" && socialHttpsUrl(extended.bridgyOriginalUrl)
      ? extended.bridgyOriginalText
      : typeof extended.fullText === "string" && socialHttpsUrl(extended.fediverseId)
        ? extended.fullText
        : undefined;
  if (!originalHtml) return record;
  const prefix = record.text.replace(/\s*\[(?:…|\.\.\.)\]$/, "");
  if (!prefix) return record;

  const template = document.createElement("template");
  template.innerHTML = originalHtml;
  const encoder = new TextEncoder();
  const prefixBytes = encoder.encode(prefix).length;
  const preservedPreviewFacets = record.facets?.filter(facet => facet.index.byteEnd <= prefixBytes) ?? [];
  const allHtmlFacets: AppBskyRichtextFacet.Main[] = [];
  const continuationFacets: AppBskyRichtextFacet.Main[] = [...preservedPreviewFacets];
  let text = "";
  let bytes = 0;
  function append(value: string) {
    if (!value) return;
    if (/^[ \t\r\n]+$/.test(value) && (!text || text.endsWith("\n"))) return;
    text += value;
    bytes += encoder.encode(value).length;
  }
  function trimTrailingInlineSpace() {
    const trimmed = text.replace(/[ \t]+$/, "");
    if (trimmed.length === text.length) return;
    bytes -= encoder.encode(text.slice(trimmed.length)).length;
    text = trimmed;
  }
  function paragraph() {
    trimTrailingInlineSpace();
    if (text && !text.endsWith("\n\n")) append(text.endsWith("\n") ? "\n" : "\n\n");
  }
  function visit(node: Node) {
    if (node.nodeType === 3) return append(node.textContent ?? "");
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.matches("script,style,iframe,object,template,svg,math,[hidden],.invisible")) return;
    if (element.localName === "br") {
      trimTrailingInlineSpace();
      return append("\n");
    }
    const block = element.matches("p,blockquote,div,li,pre,h1,h2,h3,h4,h5,h6");
    if (block) paragraph();
    const byteStart = bytes;
    for (const child of element.childNodes) visit(child);
    if (element.localName === "a" && bytes > byteStart) {
      const uri = socialHttpsUrl(element.getAttribute("href"));
      if (uri) {
        const facet: AppBskyRichtextFacet.Main = {
          index: { byteStart, byteEnd: bytes },
          features: [{ $type: "app.bsky.richtext.facet#link", uri }],
        };
        allHtmlFacets.push(facet);
        // Keep the native mention and link facets on the unchanged preview.
        if (byteStart >= prefixBytes) continuationFacets.push(facet);
      }
    }
    if (block) paragraph();
  }
  for (const child of template.content.childNodes) visit(child);
  text = text.trimEnd();
  if (text.startsWith(prefix) && text.length > prefix.length) {
    return { ...record, text, facets: continuationFacets };
  }
  const compared = stripAskHeader(normalizePreviewComparison(prefix), normalizePreviewComparison(text));
  if (compared.preview && compared.full.startsWith(compared.preview) && compared.full.length > compared.preview.length) {
    return { ...record, text, facets: allHtmlFacets };
  }
  return record;
}
