"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { AppBskyEmbedImages } from "@atproto/api";
import { useState } from "react";
import { CachedImage } from "@/components/shared/CachedImage";
import { SocialAltTextBadge } from "./SocialAltTextBadge";

export function SocialPhotoGrid({ images, onOpen }: {
  images: readonly AppBskyEmbedImages.ViewImage[];
  onOpen: (index: number) => void;
}) {
  const terms = useSocialTerminology();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  return <div role="group" aria-label={`${terms.post} Images`} className="grid aspect-[3/2] grid-cols-2 gap-1 overflow-hidden rounded-xl">
    {images.map((image, index) => <div key={`${index}:${image.thumb}`}
      className={`relative min-h-0 min-w-0 ${images.length === 3 && index === 0 ? "row-span-2" : ""}`}>
      <button type="button" aria-label={`Open Image ${index + 1}${image.alt ? `: ${image.alt}` : ""}`}
        className="relative block h-full w-full overflow-hidden bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onClick={event => { event.stopPropagation(); onOpen(index); }}>
        <CachedImage width={image.aspectRatio?.width ?? 1200} height={image.aspectRatio?.height ?? 800}
          src={image.thumb} alt={image.alt} draggable={false} loading="lazy" className="block h-full w-full object-cover"
          onError={() => setFailed(previous => new Set(previous).add(image.thumb))}
          onLoad={() => setFailed(previous => {
            if (!previous.has(image.thumb)) return previous;
            const next = new Set(previous);
            next.delete(image.thumb);
            return next;
          })} />
        {failed.has(image.thumb) && <span role="status" className="absolute inset-0 grid place-items-center bg-muted p-2 text-xs">Image Couldn’t Be Loaded</span>}
      </button>
      <SocialAltTextBadge placement="bottom-left" alt={image.alt} label={`View Image ${index + 1} Alt Text`} />
    </div>)}
  </div>;
}
