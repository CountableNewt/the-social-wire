import { AppBskyRichtextFacet, RichText, type Agent } from "@atproto/api";
import { socialMarkdownBlocks, socialMarkdownInline, type SocialMarkdownInline } from "@/components/Social/socialMarkdown";

type ByteRange = { byteStart: number; byteEnd: number };

/** Resolve bare Markdown domains while rejecting credentials and unsafe schemes. */
export function markdownPostLinkUrl(value: string): string | undefined {
  try {
    const candidate = /^[\p{L}\p{N}](?:[\p{L}\p{N}.-]*\.)[\p{L}]{2,}(?::\d+)?(?:[/?#]|$)/u.test(value) ? `https://${value}` : value;
    const url = new URL(candidate);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Incomplete destinations remain literal source. */ }
  return undefined;
}

/** Publish Markdown verbatim; native facets retain offsets in that exact source. */
export function compilePostText(source: string) {
  const links: AppBskyRichtextFacet.Main[] = [];
  const protectedRanges: ByteRange[] = [];
  const bytes = (index: number) => new TextEncoder().encode(source.slice(0, index)).length;
  const range = (start: number, end: number) => ({ byteStart: bytes(start), byteEnd: bytes(end) });
  const inline = (nodes: SocialMarkdownInline[], href?: string) => {
    for (const node of nodes) {
      if (node.kind === "code") { protectedRanges.push(range(node.start, node.end)); continue; }
      if (node.kind === "text") {
        if (href && node.end > node.start) links.push({ index: range(node.start, node.end), features: [{ $type: "app.bsky.richtext.facet#link", uri: href }] });
        continue;
      }
      if (node.kind === "link") {
        protectedRanges.push(range(node.start, node.end));
        const destination = markdownPostLinkUrl(node.href);
        if (destination) inline(node.children, destination);
      } else if ("children" in node) inline(node.children, href);
    }
  };
  const parseInline = (value: string, offset: number) => {
    const rich = new RichText({ text: value });
    rich.detectFacetsWithoutResolution();
    let cursor = offset;
    const ranges: { start: number; end: number }[] = [];
    for (const segment of rich.segments()) {
      if (segment.facet) ranges.push({ start: cursor, end: cursor + segment.text.length });
      cursor += segment.text.length;
    }
    return socialMarkdownInline(value, offset, ranges);
  };
  for (const block of socialMarkdownBlocks(source)) {
    if (block.kind === "code") protectedRanges.push(range(block.start, block.end));
    else if (block.kind === "list") for (const item of block.items) inline(parseInline(item.text, item.start));
    else inline(parseInline(block.text, block.contentStart));
  }
  const mergeFacets = (detected: AppBskyRichtextFacet.Main[] = []) => [
    ...links,
    ...detected.filter(facet => !protectedRanges.some(range => facet.index.byteStart < range.byteEnd && facet.index.byteEnd > range.byteStart))
      .map(facet => ({ ...facet, features: facet.features.filter(feature => !AppBskyRichtextFacet.isMention(feature) || feature.did.startsWith("did:")) }))
      .filter(facet => facet.features.length),
  ].sort((a, b) => a.index.byteStart - b.index.byteStart);
  const detectionBytes = new TextEncoder().encode(source);
  for (const range of protectedRanges) detectionBytes.fill(32, range.byteStart, range.byteEnd);
  const detectionText = new TextDecoder().decode(detectionBytes);
  const rich = new RichText({ text: detectionText });
  rich.detectFacetsWithoutResolution();
  return { text: source, detectionText, facets: mergeFacets(rich.facets), explicitLinkFacets: links, mergeFacets };
}

export async function resolvePostText(source: string, agent: Agent) {
  const compiled = compilePostText(source);
  const rich = new RichText({ text: compiled.detectionText });
  await rich.detectFacets(agent);
  return { text: compiled.text, facets: compiled.mergeFacets(rich.facets) };
}
