"use client";
import { useContext, useMemo, type ReactNode } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { useAuth } from "@/hooks/useAuth";
import { useStandardSiteEmbed } from "@/hooks/useStandardSiteEmbed";
import { StandardSiteArticleCard } from "./StandardSiteArticleCard";
import { StandardSiteArticleActions } from "./StandardSiteArticleActions";
import { SocialFeedViewportContext } from "./SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";

export function SocialStandardSiteEmbed({ external, href, fallback }: {
  external: AppBskyEmbedExternal.ViewExternal; href: string; fallback: ReactNode;
}) {
  const { session, oauthSessionReloadSeq } = useAuth();
  const viewport = useContext(SocialFeedViewportContext);
  const metadata = useStandardSiteEmbed(href);
  const content = useMemo(() => !metadata.data ? fallback : <StandardSiteArticleCard metadata={metadata.data} thumb={external.thumb} anchorUrl={href}>
    <StandardSiteArticleActions key={`${session?.did}:${oauthSessionReloadSeq}:${metadata.data.documentUri}`} metadata={metadata.data} />
  </StandardSiteArticleCard>, [metadata.data, external.thumb, href, session?.did, oauthSessionReloadSeq, fallback]);
  // Metadata updates originate here, so the outer feed boundary does not update.
  return viewport ? <SocialFeedViewportBoundary {...viewport}>{content}</SocialFeedViewportBoundary> : content;
}
