"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { CachedImage } from "@/components/shared/CachedImage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { AppBskyEmbedImages } from "@atproto/api";
import { socialHttpsUrl } from "./socialUrls";
import { SocialAltTextBadge } from "./SocialAltTextBadge";
import { SocialImageDialog } from "./SocialImageDialog";

import { SocialPhotoPositions } from "./SocialPhotoPositions";
import { SocialPhotoGrid } from "./SocialPhotoGrid";
import { createCarouselWheelHandler } from "./socialCarouselWheel";

export function SocialImageGallery({ images }: { images: readonly AppBskyEmbedImages.ViewImage[] }) {
  const terms = useSocialTerminology();
  const safeImages = useMemo(() => images.filter(image => socialHttpsUrl(image.thumb)), [images]);
  const [gallery, setGallery] = useState({ active: 0, displayedThumb: "", loaded: new Set<string>(), failed: new Set<string>() });
  const navigate = useCallback((next: number | ((previous: number) => number)) => {
    setGallery(current => {
      const active = Math.min(current.active, safeImages.length - 1);
      const image = safeImages[active];
      const displayedThumb = image && (current.loaded.has(image.thumb) || current.failed.has(image.thumb))
        ? image.thumb : current.displayedThumb;
      const target = typeof next === "function" ? next(active) : next;
      return { ...current, active: Math.max(0, Math.min(target, safeImages.length - 1)), displayedThumb };
    });
  }, [safeImages]);
  const carousel = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; horizontal: boolean; vertical: boolean } | null>(null);
  const suppressClick = useRef(false);
  const clearClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(clearClick.current), []);
  useEffect(() => {
    const element = carousel.current;
    if (!element || safeImages.length < 5) return;
    const wheel = createCarouselWheelHandler(direction => navigate(previous => previous + direction));
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [navigate, safeImages.length]);
  if (!safeImages.length) return null;
  const index = Math.min(gallery.active, safeImages.length - 1);
  const image = safeImages[index];
  const ready = gallery.loaded.has(image.thumb) || gallery.failed.has(image.thumb);
  const displayedThumb = ready ? image.thumb
    : safeImages.find(item => item.thumb === gallery.displayedThumb)?.thumb ?? safeImages[0].thumb;
  const displayedIndex = ready ? index : safeImages.findIndex(item => item.thumb === displayedThumb);
  // Keep the feed row fixed while paging or loading differently sized photos.
  const ratio = safeImages[0].aspectRatio;
  const aspectRatio = ratio && Number.isFinite(ratio.width) && Number.isFinite(ratio.height) && ratio.width > 0 && ratio.height > 0
    ? `${ratio.width} / ${ratio.height}` : "1 / 1";
  const multiple = safeImages.length >= 5;
  const select = (next: number) => { navigate(next); setSelected(next); };
  const selectedIndex = selected === null ? null : Math.min(selected, safeImages.length - 1);
  return <>
    {safeImages.length > 1 && !multiple ? <SocialPhotoGrid images={safeImages} onOpen={setSelected} /> :
    <div ref={carousel} role="group" aria-roledescription={multiple ? "carousel" : undefined} aria-label={`${terms.post} Images`} className="flex min-w-0 flex-col gap-2"
      style={{ touchAction: "pan-y" }}
      onClickCapture={event => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
      onPointerDown={event => {
        const target = event.target as Element;
        if (!multiple || event.button !== 0 || (target.closest("button, a, input, textarea, select, [role='button']") && !target.closest("[data-gallery-image]"))) return;
        if (event.isPrimary === false || drag.current) { drag.current = null; return; }
        suppressClick.current = false;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false, vertical: false };
      }}
      onPointerMove={event => {
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId || gesture.vertical) return;
        const dx = Math.abs(event.clientX - gesture.x), dy = Math.abs(event.clientY - gesture.y);
        if (!gesture.horizontal && dy > 10 && dy > dx) { gesture.vertical = true; return; }
        if (!gesture.horizontal && dx > 12 && dx > dy * 1.5) {
          gesture.horizontal = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }
        if (gesture.horizontal) event.preventDefault();
      }}
      onPointerUp={event => {
        const gesture = drag.current;
        drag.current = null;
        if (!gesture || gesture.id !== event.pointerId || !gesture.horizontal) return;
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        suppressClick.current = true;
        clearTimeout(clearClick.current);
        clearClick.current = setTimeout(() => { suppressClick.current = false; }, 300);
        const dx = event.clientX - gesture.x;
        if (Math.abs(dx) >= 40) navigate(index + (dx < 0 ? 1 : -1));
      }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={event => {
        if (!multiple || !event.currentTarget.contains(event.target as Node)) return;
        const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? safeImages.length - 1 : undefined;
        if (next !== undefined) { event.preventDefault(); event.stopPropagation(); navigate(next); }
      }}>
      <div className="relative min-w-0">
        <button type="button" data-gallery-image aria-label={`Open Image ${index + 1}${image.alt ? `: ${image.alt}` : ""}`}
          style={{ aspectRatio }}
          aria-busy={!ready}
          className="relative block w-full min-w-0 overflow-hidden rounded-xl bg-muted outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          onClick={event => { event.stopPropagation(); setSelected(index); }}>
          {safeImages.map((item, position) => <CachedImage key={`${item.thumb}:${position}`} src={socialHttpsUrl(item.thumb)} alt={item.alt}
            aria-hidden={position !== displayedIndex} width={item.aspectRatio?.width ?? 1200} height={item.aspectRatio?.height ?? 800}
            loading="lazy" draggable={false}
            onLoad={() => setGallery(current => {
              const failed = new Set(current.failed);
              failed.delete(item.thumb);
              return { ...current, loaded: new Set(current.loaded).add(item.thumb), failed };
            })}
            onError={() => setGallery(current => ({ ...current, failed: new Set(current.failed).add(item.thumb) }))}
            className={`absolute inset-0 block h-full w-full object-contain ${position === displayedIndex && !gallery.failed.has(item.thumb) ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"}`} />)}
          {gallery.failed.has(image.thumb) ? <span role="status" className="absolute inset-0 flex items-center justify-center p-4 text-sm text-muted-foreground">Image Couldn’t Be Loaded</span> : null}
        </button>
        <SocialAltTextBadge placement="bottom-left" key={`${image.thumb}:${index}`} alt={image.alt} label={`View Image ${index + 1} Alt Text`} />
      </div>
      {multiple ? <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label="Previous Photo" disabled={index === 0} className="rounded-md p-1 hover:bg-muted disabled:opacity-40" onClick={event => { event.stopPropagation(); navigate(index - 1); }}><ChevronLeft aria-hidden="true" className="size-5" /></button>
        <span className="sr-only" aria-live="polite">{index + 1} / {safeImages.length}</span>
        <SocialPhotoPositions index={index} total={safeImages.length} onSelect={navigate} />
        <button type="button" aria-label="Next Photo" disabled={index === safeImages.length - 1} className="rounded-md p-1 hover:bg-muted disabled:opacity-40" onClick={event => { event.stopPropagation(); navigate(index + 1); }}><ChevronRight aria-hidden="true" className="size-5" /></button>
      </div> : null}
    </div>}
    {selectedIndex !== null ? <SocialImageDialog image={safeImages[selectedIndex]} index={selectedIndex} total={safeImages.length}
      onSelect={select} onClose={() => setSelected(null)} onPrevious={() => select((selectedIndex + safeImages.length - 1) % safeImages.length)} onNext={() => select((selectedIndex + 1) % safeImages.length)} /> : null}
  </>;
}
