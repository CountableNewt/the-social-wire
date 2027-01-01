"use client";

import {
  AppBskyEmbedExternal,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyEmbedRecordWithMedia,
  AppBskyEmbedVideo,
  AppBskyFeedPost,
  type AppBskyFeedDefs,
  type ModerationOpts,
} from "@atproto/api";
import { streamplaceChannelFromUrl } from "@/lib/streamplaceChannel";
import { SocialStreamplaceEmbed } from "./SocialStreamplaceEmbed";
import { SocialExternalEmbed } from "./SocialExternalEmbed";
import { SocialVideoCaptionTracks } from "./SocialVideoCaptionTracks";
import { SocialVideoPlayer } from "./SocialVideoPlayer";
import { SocialImageGallery } from "./SocialImageGallery";
import { socialHttpsUrl } from "./socialUrls";
import { socialExternalGif } from "./socialExternalGif";
import { SocialGifEmbed } from "./SocialGifEmbed";
import { socialGalleryImages } from "./socialGalleryImages";
import { SocialYouTubeEmbed } from "./SocialYouTubeEmbed";
import { socialYouTubePlayerUrl } from "./socialYouTubePlayerUrl";
import { SocialQuotedPost } from "./SocialQuotedPost";
import { SocialWebTileEmbed } from "./SocialWebTileEmbed";
import { webTileFallbackUrl, webTileReferenceFromQuotedRecord } from "@/lib/webTileReference";

type Embed = AppBskyFeedDefs.PostView["embed"] | AppBskyEmbedRecord.View;

export function SocialPostEmbed({
  embed,
  moderation,
  depth = 0,
  authorDid,
  recordEmbed,
  videoTitle,
  videoAuthor,
  onOpenPost,
}: {
  embed: Embed;
  moderation: ModerationOpts;
  depth?: number;
  authorDid?: string;
  recordEmbed?: AppBskyFeedPost.Record["embed"];
  videoTitle?: string;
  videoAuthor?: string;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  if (!embed) return null;
  if (depth > 1)
    return (
      <p className="text-sm text-muted-foreground">
        Nested content unavailable.
      </p>
    );
  if (AppBskyEmbedImages.isView(embed))
    return <SocialImageGallery images={embed.images} />;
  const gallery = socialGalleryImages(embed);
  if (gallery) return <SocialImageGallery images={gallery} />;
  if (AppBskyEmbedExternal.isView(embed)) {
    const href = socialHttpsUrl(embed.external.uri);
    if (!href) return null;
    const channel = streamplaceChannelFromUrl(href);
    if (channel) return <SocialStreamplaceEmbed external={embed.external} href={href} identifier={channel} />;
    const gif = socialExternalGif(embed.external);
    if (gif) return <SocialGifEmbed key={gif.fullsize} external={embed.external} image={gif} />;
    const youtube = socialYouTubePlayerUrl(href);
    if (youtube) return <SocialYouTubeEmbed external={embed.external} href={href} src={youtube} />;
    return <SocialExternalEmbed external={embed.external} href={href} recordEmbed={recordEmbed} />;
  }
  if (AppBskyEmbedVideo.isView(embed)) {
    const src = socialHttpsUrl(embed.playlist);
    if (!src) return null;
    const captionTracks = authorDid && AppBskyEmbedVideo.isMain(recordEmbed) && recordEmbed.captions?.length
      ? <SocialVideoCaptionTracks authorDid={authorDid} captions={recordEmbed.captions} /> : undefined;
    return <SocialVideoPlayer captionTracks={captionTracks} key={src} video={embed} src={src} title={videoTitle} author={videoAuthor} />;
  }
  if (AppBskyEmbedRecordWithMedia.isView(embed))
    return (
      <div className="flex flex-col gap-3">
        <SocialPostEmbed
          embed={embed.media}
          authorDid={authorDid}
          recordEmbed={AppBskyEmbedRecordWithMedia.isMain(recordEmbed) ? recordEmbed.media : undefined}
          videoTitle={videoTitle}
          videoAuthor={videoAuthor}
          moderation={moderation}
          onOpenPost={onOpenPost}
          depth={depth}
        />
        <SocialPostEmbed
          // This nested schema reference may omit its optional $type in AppView responses.
          embed={{
            ...embed.record,
            $type: embed.record.$type ?? "app.bsky.embed.record#view",
          }}
          moderation={moderation}
          onOpenPost={onOpenPost}
          depth={depth}
        />
      </div>
    );
  if (!AppBskyEmbedRecord.isView(embed))
    return (
      <p className="text-sm text-muted-foreground">Attachment unavailable.</p>
    );
  const quote = embed.record;
  const quotedTileRef = webTileReferenceFromQuotedRecord(embed, recordEmbed);
  if (quotedTileRef) {
    const fallbackHref = webTileFallbackUrl(quotedTileRef.uri);
    const fallbackCard = (
      <a
        href={fallbackHref}
        target="_blank"
        rel="noopener noreferrer"
        className="block rounded-xl border bg-muted/30 p-3 text-sm hover:bg-muted/60"
      >
        <p className="font-medium">Web Tile</p>
        <p className="truncate text-xs text-muted-foreground">{fallbackHref}</p>
      </a>
    );
    return (
      <SocialWebTileEmbed
        key={quotedTileRef.uri}
        tileRef={quotedTileRef}
        href={fallbackHref}
        fallback={fallbackCard}
      />
    );
  }
  if (
    !AppBskyEmbedRecord.isViewRecord(quote) ||
    !AppBskyFeedPost.isRecord(quote.value)
  )
    return (
      <p className="rounded-xl border p-3 text-sm text-muted-foreground">
        Quoted content unavailable.
      </p>
    );
  return <SocialQuotedPost quote={quote} moderation={moderation} depth={depth} onOpenPost={onOpenPost} />;
}
