"use client";

import { useContext, type ReactNode } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { useForgeEmbed } from "@/hooks/useForgeEmbed";
import type { ForgeEmbedMetadata } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { SocialFeedViewportContext } from "../SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "../SocialFeedViewportBoundary";
import { ForgeCommitBody, ForgePipelineBody } from "./ForgeCommitBody";
import { ForgeRepoBody } from "./ForgeRepoBody";
import { ForgeStringBody } from "./ForgeStringBody";
import { ForgeTicketBody } from "./ForgeTicketBody";
import { ForgeUserBody } from "./ForgeUserBody";

export function ForgeEmbedCard({ data }: { data: ForgeEmbedMetadata }) {
  switch (data.kind) {
    case "repo":
      return <ForgeRepoBody data={data} />;
    case "issue":
    case "pull":
      return <ForgeTicketBody data={data} />;
    case "string":
      return <ForgeStringBody data={data} />;
    case "user":
      return <ForgeUserBody data={data} />;
    case "commit":
      return <ForgeCommitBody data={data} />;
    case "pipeline":
      return <ForgePipelineBody data={data} />;
  }
}

/** Rich Tangled and Knotless forge folio embed; falls back to the plain link card while loading or on miss. */
export function SocialForgeEmbed({
  external,
  href,
  fallback,
}: {
  external: AppBskyEmbedExternal.ViewExternal;
  href: string;
  fallback: ReactNode;
}) {
  const viewport = useContext(SocialFeedViewportContext);
  const query = useForgeEmbed(href, true, {
    title: external.title,
    description: external.description,
  });
  const bounded = (node: ReactNode) =>
    viewport ? <SocialFeedViewportBoundary {...viewport}>{node}</SocialFeedViewportBoundary> : node;
  if (!query.data) return bounded(fallback);
  return bounded(<ForgeEmbedCard data={query.data} />);
}
