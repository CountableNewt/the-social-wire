"use client";

import { useMemo } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { BlockDocumentRenderer, importMarkdownDocument } from "@samclemente/markdown-editor";
import type { ArticlePublication, PublishedArticle } from "@/lib/articles/articlePublishingTypes";
import { publishedArticleUrl } from "@/lib/articles/publishedArticleUrl";
import { normalizeArticleTags } from "@/lib/articles/articleTags";
import { EntryArticleEmbed } from "@/components/EntryDetail/EntryArticleEmbed";
import { Button } from "@/components/ui/button";
import { articleMetadataPanelClasses } from "./articleMetadataPanel";
import { ArticlePanelResizeHandle } from "./ArticlePanelResizeHandle";
import { ArticleTagChip } from "./ArticleTagChip";

export function PublishedArticleView({ article, publications, metadataVisible, onMetadataClose, metadataWidth, onMetadataWidthChange, busy = false, onEdit, onDelete }: {
  article: PublishedArticle;
  publications: ArticlePublication[];
  metadataVisible: boolean;
  onMetadataClose?: () => void;
  metadataWidth: number;
  onMetadataWidthChange: (width: number) => void;
  busy?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { record } = article;
  const title = typeof record.title === "string" ? record.title : "Untitled Article";
  const content = record.content as { $type?: string; text?: { markdown?: unknown } } | undefined;
  const markdown = content?.$type === "at.markpub.markdown" && typeof content.text?.markdown === "string" ? content.text.markdown : undefined;
  const document = useMemo(() => markdown ? importMarkdownDocument(markdown) : undefined, [markdown]);
  const url = publishedArticleUrl(article, publications);
  const publication = publications.find(value => value.uri === record.site);
  const plainBody = typeof record.textContent === "string" ? record.textContent : "";
  const tags = normalizeArticleTags(Array.isArray(record.tags) ? record.tags : []);
  return <div className="relative flex min-h-0 flex-1 overflow-hidden">
    <section aria-label="Published Article" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <header className="mb-6 space-y-3"><h1 className="break-words text-3xl font-semibold">{title}</h1>{typeof record.description === "string" ? <p className="text-muted-foreground">{record.description}</p> : null}<p className="text-xs text-muted-foreground">Published Article</p>
        {onEdit || onDelete ? <div className="flex flex-wrap gap-2">{onEdit ? <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}><Pencil className="size-4" />Edit Article</Button> : null}{onDelete ? <Button size="sm" variant="destructive" disabled={busy} onClick={onDelete}><Trash2 className="size-4" />Delete Article</Button> : null}</div> : null}
      </header>
      {document ? <article className="article-content"><BlockDocumentRenderer document={document} resolveImageURL={value => /^https?:\/\//i.test(value) ? value : undefined} /></article> : url ? <div className="flex h-[70svh] min-h-96 flex-col overflow-hidden"><EntryArticleEmbed url={url} title={title} expectedAtUri={article.uri} fallbackContent={<p className="whitespace-pre-wrap">{plainBody}</p>} /></div> : <article className="article-content whitespace-pre-wrap">{plainBody || "Open this article in its publishing app to view its content."}</article>}
    </section>
    <aside id="article-metadata" aria-label="Article Details" hidden={!metadataVisible} style={{ "--article-metadata-width": `${metadataWidth}px` } as React.CSSProperties} className={`${articleMetadataPanelClasses} ${metadataVisible ? "" : "hidden"}`} onKeyDown={event => { if (event.key === "Escape" && !window.matchMedia?.("(min-width: 64rem)").matches) onMetadataClose?.(); }}>
      <ArticlePanelResizeHandle width={metadataWidth} onWidthChange={onMetadataWidthChange} />
      <div className="h-full space-y-4 overflow-y-auto"><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Article Details</h2>{onMetadataClose ? <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Close Metadata" onClick={onMetadataClose}><X className="size-4" /></Button> : null}</div>
        {publication ? <p className="text-sm">{publication.name}</p> : null}
        {typeof record.publishedAt === "string" ? <p className="text-sm"><time dateTime={record.publishedAt}>{new Date(record.publishedAt).toLocaleString()}</time></p> : null}
        {tags.length ? <div aria-label="Article Tags" className="flex flex-wrap gap-1.5">{tags.map(tag => <ArticleTagChip key={tag} tag={tag} />)}</div> : null}
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm text-primary hover:underline">Open Article</a> : null}
      </div>
    </aside>
  </div>;
}
