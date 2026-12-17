import { HighlightedCode } from "@/components/shared/HighlightedCode";
import { AppBskyRichtextFacet, RichText, type AppBskyFeedPost } from "@atproto/api";
import type { ReactNode } from "react";
import { socialHttpsUrl } from "./socialUrls";
import { isSocialProfileActor, socialProfileActorFromUrl } from "@/lib/socialProfileNavigation";
import { SocialProfileLink } from "./SocialProfileLink";
import { socialMarkdownBlocks, socialMarkdownInline, type MarkdownRange, type SocialMarkdownInline } from "./socialMarkdown";
import { markdownPostLinkUrl } from "@/lib/composePostText";
import { cashtagFromTag, cashtagRanges } from "@/lib/cashtags";
import { CashtagHoverCard } from "./Markets/CashtagHoverCard";

type FacetRange = MarkdownRange & { href?: string; actor?: string; cashtag?: string };
const linkClassName = "text-primary underline-offset-4 hover:underline";

/** `cashtags` adds live price chips; it needs the app's auth and query providers. */
export function SocialRichText({ record, markdown = true, cashtags = false }: { record: AppBskyFeedPost.Record; markdown?: boolean; cashtags?: boolean }) {
  // The SDK converts UTF-8 byte facets before Markdown is interpreted. Keeping
  // source positions lets formatting and emoji coexist with native facet links.
  const facets: FacetRange[] = [];
  let offset = 0;
  for (const segment of new RichText({ text: record.text, facets: record.facets }).segments()) {
    if (segment.facet) {
      const feature = segment.facet.features.find(value => AppBskyRichtextFacet.isLink(value) || AppBskyRichtextFacet.isMention(value) || AppBskyRichtextFacet.isTag(value));
      let href: string | undefined;
      let actor: string | undefined;
      let cashtag: string | undefined;
      if (AppBskyRichtextFacet.isLink(feature)) href = socialHttpsUrl(feature.uri);
      else if (AppBskyRichtextFacet.isMention(feature) && feature.did.startsWith("did:") && isSocialProfileActor(feature.did)) actor = feature.did;
      else if (AppBskyRichtextFacet.isTag(feature)) {
        href = `https://bsky.app/search?q=${encodeURIComponent(`#${feature.tag}`)}`;
        if (cashtags) cashtag = cashtagFromTag(feature.tag) ?? undefined;
      }
      facets.push({ start: offset, end: offset + segment.text.length, href, actor, cashtag });
    }
    offset += segment.text.length;
  }
  // Many clients publish cashtags without tag facets; link those occurrences too.
  if (cashtags) {
    for (const range of cashtagRanges(record.text, facets.map(facet => [facet.start, facet.end]))) {
      facets.push({ start: range.start, end: range.end, cashtag: range.ticker });
    }
    facets.sort((a, b) => a.start - b.start);
  }
  const anchor = (href: string, children: ReactNode, key: number) => {
    const actor = socialProfileActorFromUrl(href);
    return actor ? <SocialProfileLink key={key} actor={actor} className={linkClassName}>{children}</SocialProfileLink> : <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={linkClassName}>{children}</a>;
  };
  const textWithFacets = (node: Extract<SocialMarkdownInline, { kind: "text" | "code" }>): ReactNode => {
    const children: ReactNode[] = [];
    let cursor = node.start;
    for (const facet of facets.filter(range => (range.href || range.actor || range.cashtag) && range.end > node.start && range.start < node.end)) {
      const start = Math.max(cursor, facet.start);
      const end = Math.min(node.end, facet.end);
      if (start > cursor) children.push(node.text.slice(cursor - node.start, start - node.start));
      if (end > start) {
        const text = node.text.slice(start - node.start, end - node.start);
        children.push(facet.cashtag ? <CashtagHoverCard key={start} ticker={facet.cashtag}>{text}</CashtagHoverCard>
          : facet.actor ? <SocialProfileLink key={start} actor={facet.actor} className={linkClassName}>{text}</SocialProfileLink> : anchor(facet.href!, text, start));
      }
      cursor = Math.max(cursor, end);
    }
    if (cursor < node.end) children.push(node.text.slice(cursor - node.start));
    return children;
  };
  const renderInline = (nodes: SocialMarkdownInline[], suppressLinks = false): ReactNode => nodes.map(node => {
    switch (node.kind) {
      case "text": return <span key={node.start}>{suppressLinks ? node.text : textWithFacets(node)}</span>;
      case "code": return <code key={node.start} className="rounded bg-muted px-1 font-mono text-[0.9em]">{node.text}</code>;
      case "strong": return <strong key={node.start}>{renderInline(node.children, suppressLinks)}</strong>;
      case "emphasis": return <em key={node.start}>{renderInline(node.children, suppressLinks)}</em>;
      case "link": {
        const href = socialHttpsUrl(markdownPostLinkUrl(node.href));
        const children = renderInline(node.children, true);
        return href && !suppressLinks ? anchor(href, children, node.start) : <span key={node.start}>{children}</span>;
      }
    }
  });
  const inline = (text: string, start: number) => renderInline(socialMarkdownInline(text, start, facets));

  if (!markdown) return <div data-authored-content="" className="whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]">{textWithFacets({ kind: "text", text: record.text, start: 0, end: record.text.length })}</div>;

  return <div data-authored-content="" className="flex flex-col gap-2 break-words text-sm leading-relaxed [overflow-wrap:anywhere]">
    {socialMarkdownBlocks(record.text).map(block => {
      switch (block.kind) {
        case "code": return <pre key={block.start} className="max-w-full overflow-x-auto whitespace-pre rounded-lg bg-muted p-3"><HighlightedCode source={block.text} language={block.language} /></pre>;
        case "heading": {
          const Heading = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
          return <Heading key={block.start} className="whitespace-pre-wrap font-semibold">{inline(block.text, block.contentStart)}</Heading>;
        }
        case "quote": return <blockquote key={block.start} className="whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground">{inline(block.text, block.contentStart)}</blockquote>;
        case "list": {
          const List = block.ordered ? "ol" : "ul";
          return <List key={block.start} className={block.ordered ? "list-decimal pl-5" : "list-disc pl-5"}>{block.items.map(item => <li key={item.start} className="whitespace-pre-wrap">{inline(item.text, item.start)}</li>)}</List>;
        }
        case "paragraph": return <p key={block.start} className="whitespace-pre-wrap">{inline(block.text, block.contentStart)}</p>;
      }
    })}
  </div>;
}
