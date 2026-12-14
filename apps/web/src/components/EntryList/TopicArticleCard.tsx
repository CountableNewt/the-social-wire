"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CachedImage } from "@/components/shared/CachedImage";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { useAuth } from "@/hooks/useAuth";
import { articleListRowButtonClassName } from "@/lib/articleListCardStyles";
import { fetchLinkPreview } from "@/lib/composeLinkPreviewClient";
import { decodeHtmlEntities } from "@/lib/decodeHtmlEntities";
import { outboundLinkProps } from "@/lib/outboundLinks";
import type { TopicArticle } from "@/lib/topicArticles";
import { EntryCardActionMenu } from "./EntryCardActionMenu";
import { ArticleRowContent } from "./ArticleRowContent";

export function TopicArticleCard({ article }: { article: TopicArticle }) {
  const { url, title, description, thumbnail, sharers } = article;
  return (
    <div className="relative">
      <a href={url} {...outboundLinkProps} className={`group/entry-row ${articleListRowButtonClassName({})} pr-11`}>
        <ArticleRowContent
          key={thumbnail}
          title={title}
          summary={description}
          publication={{ name: new URL(url).hostname }}
          thumbnailUrl={thumbnail}
          imageFallback={<PublisherImage url={url} failedSource={thumbnail} />}
          footer={sharers.length > 0 && (
            <p className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Shared by {sharers.slice(0, 3).map(handle => `@${handle}`).join(", ")}
              {sharers.length > 3 && ` and ${sharers.length - 3} more`}
            </p>
          )}
        />
      </a>
      <div className="absolute right-2.5 bottom-2.5">
        <EntryCardActionMenu entry={{
          entryId: url,
          originalUrl: url,
          title: decodeHtmlEntities(title),
          summary: description,
          thumbnailUrl: thumbnail,
          publishedAt: "",
        }} />
      </div>
    </div>
  );
}

// Only resolve publisher metadata for visible cards after exhausting AppView images.
function PublisherImage({ url, failedSource }: { url: string; failedSource?: string }) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const container = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!container.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const preview = useQuery({
    queryKey: ["topicImage", session?.did, oauthSessionReloadSeq, url],
    enabled: !!session && visible,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== session?.did) return null;
      return socialHttpsUrl((await fetchLinkPreview(oauth, url, signal))?.image) ?? null;
    },
    staleTime: 30 * 60_000,
    gcTime: 30 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const src = preview.data;
  return <span ref={container} className="absolute inset-0" aria-hidden>
    {src && src !== failedSource && src !== failed &&
      <CachedImage src={src} alt="" width={192} height={178} className="size-full object-cover"
        onError={() => setFailed(src)} />}
  </span>;
}
