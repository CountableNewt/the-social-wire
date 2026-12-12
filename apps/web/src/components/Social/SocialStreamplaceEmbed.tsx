"use client";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { useLiveStreams } from "@/hooks/useLiveStreams";
import { StreamPreviewCard } from "@/components/media/StreamPreviewCard";
import { socialHttpsUrl } from "./socialUrls";

export function SocialStreamplaceEmbed({ external, identifier, href }: {
  external: AppBskyEmbedExternal.ViewExternal;
  identifier: string;
  href: string;
}) {
  const directory = useLiveStreams();
  const channel = directory.isSuccess && directory.data.find(stream => stream.handle === identifier || stream.did === identifier);
  return <StreamPreviewCard
    channel={channel || {
      handle: identifier,
      did: identifier.startsWith("did:") ? identifier : undefined,
      title: external.title.trim() || `Watch ${identifier} on Streamplace`,
      poster: socialHttpsUrl(external.thumb),
    }}
    live={!!channel}
    embedded
    description={external.description}
    href={href}
  />;
}
