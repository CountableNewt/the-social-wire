"use client";

/* eslint-disable @next/next/no-img-element -- The full-size publisher image is displayed without transcoding. */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { AppBskyEmbedImages } from "@atproto/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { socialHttpsUrl } from "./socialUrls";
import {
  clampImageTransform,
  fittedImageSize,
  INITIAL_IMAGE_TRANSFORM,
  pinchImage,
  zoomImageAt,
  type ImagePoint,
  type ImageSize,
  type ImageTransform,
} from "./socialImageTransform";
import {
  copySocialImageBlob,
  fetchSocialImageBlob,
  saveSocialImageBlob,
} from "./socialImageActions";

import { createCarouselWheelHandler } from "./socialCarouselWheel";
import { SocialPhotoPositions } from "./SocialPhotoPositions";

type SocialImageDialogProps = {
  image: AppBskyEmbedImages.ViewImage;
  index: number;
  total: number;
  onSelect: (index: number) => void;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
};

export function SocialImageDialog(props: SocialImageDialogProps) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const latest = useRef(props);
  const [showAlt, setShowAlt] = useState(false);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  useEffect(() => {
    const element = panel;
    if (!element) return;
    const navigate = createCarouselWheelHandler(direction => {
      if (direction < 0) latest.current.onPrevious?.(); else latest.current.onNext?.();
    });
    const wheel = (event: WheelEvent) => {
      if (latest.current.total > 1 && !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest("[data-photo-description]"))) navigate(event);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [panel]);
  return <Dialog open onOpenChange={open => { if (!open) props.onClose(); }}>
    <DialogContent ref={setPanel} className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] flex-col gap-3 sm:max-w-5xl"
      onClick={event => event.stopPropagation()}>
      <SocialImageDialogContent key={`${props.image.fullsize}:${props.index}`} {...props} showAlt={showAlt} onToggleAlt={() => setShowAlt(value => !value)} />
    </DialogContent>
  </Dialog>;
}

// Reset image gestures and loading without recreating the dialog's focus/scroll lock.
function SocialImageDialogContent({ image, index, total, onPrevious, onNext, onSelect, showAlt, onToggleAlt }: SocialImageDialogProps & { showAlt: boolean; onToggleAlt: () => void }) {
  const descriptionId = useId();
  const source = socialHttpsUrl(image.fullsize) ?? socialHttpsUrl(image.thumb)!;
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    setViewport(node);
  }, []);
  const pointers = useRef(new Map<number, ImagePoint>());
  const swipe = useRef<{ id: number; start: ImagePoint } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const transformRef = useRef<ImageTransform>(INITIAL_IMAGE_TRANSFORM);
  const sizeRef = useRef<ImageSize>({
    width: image.aspectRatio?.width ?? 0,
    height: image.aspectRatio?.height ?? 0,
  });
  const viewportSize = useRef<ImageSize>({ width: 0, height: 0 });
  const [transform, setTransform] = useState(INITIAL_IMAGE_TRANSFORM);
  const [fitted, setFitted] = useState<ImageSize>();
  const [blob, setBlob] = useState<Blob>();
  const [busy, setBusy] = useState<"save" | "copy" | null>(null);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  useLayoutEffect(() => { viewportRef.current?.focus({ preventScroll: true }); }, []);

  function update(value: ImageTransform) {
    const clamped = clampImageTransform(
      value,
      sizeRef.current,
      viewportSize.current,
    );
    transformRef.current = clamped;
    setTransform(clamped);
  }
  function measure() {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    viewportSize.current = { width: rect.width, height: rect.height };
    setFitted(fittedImageSize(sizeRef.current, viewportSize.current));
    update(transformRef.current);
  }
  function point(clientX: number, clientY: number): ImagePoint {
    const rect = viewportRef.current!.getBoundingClientRect();
    return {
      x: clientX - rect.left - rect.width / 2,
      y: clientY - rect.top - rect.height / 2,
    };
  }
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    const activePointers = pointers.current;
    void fetchSocialImageBlob(source, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setBlob(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "The original image could not be loaded for Save or Copy. Use Save Image to retry.",
          );
      });
    return () => {
      controller.abort();
      activePointers.clear();
    };
  }, [source]);
  useEffect(() => {
    const element = viewport;
    if (!element) return;
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(element);
    const wheel = (event: WheelEvent) => {
      if (total > 1 && !event.ctrlKey && transformRef.current.scale === 1 && Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      update(
        zoomImageAt(
          transformRef.current,
          transformRef.current.scale * Math.exp(-event.deltaY * 0.002),
          point(event.clientX, event.clientY),
          sizeRef.current,
          viewportSize.current,
        ),
      );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer?.disconnect();
      element.removeEventListener("wheel", wheel);
    };
    // Geometry and gestures use refs so native listeners never capture an old transform.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport]);

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    swipe.current = transformRef.current.scale === 1 && !pointers.current.size && total > 1
      ? { id: event.pointerId, start: point(event.clientX, event.clientY) } : null;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, point(event.clientX, event.clientY));
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const previous = [...pointers.current.values()];
    const after = point(event.clientX, event.clientY);
    pointers.current.set(event.pointerId, after);
    if (pointers.current.size >= 2) {
      swipe.current = null;
      update(
        pinchImage(
          transformRef.current,
          previous,
          [...pointers.current.values()],
          sizeRef.current,
          viewportSize.current,
        ),
      );
    } else
      update({
        ...transformRef.current,
        x: transformRef.current.x + after.x - before.x,
        y: transformRef.current.y + after.y - before.y,
      });
  }
  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    const gesture = swipe.current;
    swipe.current = null;
    pointers.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (event.type === "pointerup" && gesture?.id === event.pointerId && transformRef.current.scale === 1) {
      const end = point(event.clientX, event.clientY);
      const dx = end.x - gesture.start.x, dy = end.y - gesture.start.y;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) onNext?.(); else onPrevious?.();
      }
    }
  }
  function zoom(factor: number) {
    update(
      zoomImageAt(
        transformRef.current,
        transformRef.current.scale * factor,
        { x: 0, y: 0 },
        sizeRef.current,
        viewportSize.current,
      ),
    );
  }
  async function mediaAction(action: "save" | "copy") {
    setBusy(action);
    setError(undefined);
    setMessage(undefined);
    const signal = abortRef.current?.signal;
    try {
      const original = blob ?? (await fetchSocialImageBlob(source, signal));
      signal?.throwIfAborted();
      if (action === "save") saveSocialImageBlob(original);
      else await copySocialImageBlob(original, signal);
      if (!signal?.aborted) {
        setBlob(original);
        setMessage(
          action === "save" ? "Image download started." : "Image copied.",
        );
      }
    } catch (cause) {
      if (!signal?.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "This image could not be saved or copied.",
        );
    } finally {
      if (!signal?.aborted) setBusy(null);
    }
  }
  return (
    <>
        <div className="flex items-center justify-between gap-2 pr-8">
          <DialogTitle className="text-sm">Image {index + 1} of {total}</DialogTitle>
          <div className="flex gap-1">
            <Button variant="outline" size="xs" disabled={!!busy || !blob} onClick={() => void mediaAction("copy")}>
              <Copy />{busy === "copy" ? "Copying…" : "Copy Image"}
            </Button>
            <Button variant="outline" size="xs" disabled={!!busy} onClick={() => void mediaAction("save")}>
              <Download />{busy === "save" ? "Saving…" : "Save Image"}
            </Button>
          </div>
        </div>
        <DialogDescription className="sr-only">
          Scroll, swipe or use left and right arrow keys to change photos. Pinch to zoom.
          When zoomed in, drag or use the arrow keys to pan.
        </DialogDescription>
        <div
          ref={attachViewport}
          tabIndex={0}
          role="group"
          aria-label="Image Viewer"
          onKeyDown={(event) => {
            if (transformRef.current.scale === 1 && total > 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "ArrowLeft") onPrevious?.(); else onNext?.();
              return;
            }
            const delta = {
              ArrowLeft: { x: 40, y: 0 },
              ArrowRight: { x: -40, y: 0 },
              ArrowUp: { x: 0, y: 40 },
              ArrowDown: { x: 0, y: -40 },
            }[event.key];
            if (delta) {
              event.preventDefault();
              update({
                ...transformRef.current,
                x: transformRef.current.x + delta.x,
                y: transformRef.current.y + delta.y,
              });
            }
          }}
          className="relative flex h-[min(65dvh,44rem)] min-h-0 shrink items-center justify-center overflow-hidden rounded-xl"
          style={{
            touchAction: "none",
            cursor: transform.scale > 1 ? "grab" : "zoom-in",
          }}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerEnd}
          onPointerCancel={pointerEnd}
          onLostPointerCapture={pointerEnd}
          onDoubleClick={() =>
            transform.scale > 1 ? update(INITIAL_IMAGE_TRANSFORM) : zoom(2)
          }
        >
          <img
            src={source}
            alt={image.alt}
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              sizeRef.current = {
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              };
              measure();
            }}
            onError={() => setError("This image could not be displayed.")}
            className="block max-h-full max-w-full select-none object-contain"
            style={{
              width: fitted?.width || undefined,
              height: fitted?.height || undefined,
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            }}
          />
        </div>
        {total > 1 && <SocialPhotoPositions index={index} total={total} onSelect={onSelect} />}
        <div className="flex flex-wrap items-center justify-between gap-1">
          {image.alt.trim() && <Button variant="outline" size="xs" aria-expanded={showAlt}
            aria-controls={descriptionId} onClick={onToggleAlt}>Alt Text</Button>}
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon-xs" aria-label="Zoom Out" disabled={transform.scale <= 1} onClick={() => zoom(1 / 1.5)}><ZoomOut /></Button>
            <span className="text-xs text-muted-foreground" aria-live="polite">{Math.round(transform.scale * 100)}%</span>
            <Button variant="ghost" size="icon-xs" aria-label="Zoom In" disabled={transform.scale >= 5} onClick={() => zoom(1.5)}><ZoomIn /></Button>
            <Button variant="ghost" size="icon-xs" aria-label="Reset Zoom" onClick={() => update(INITIAL_IMAGE_TRANSFORM)}><RotateCcw /></Button>
            {total > 1 && <>
              <Button variant="outline" size="icon-xs" aria-label="Previous Image" onClick={onPrevious}><ChevronLeft /></Button>
              <Button variant="outline" size="icon-xs" aria-label="Next Image" onClick={onNext}><ChevronRight /></Button>
            </>}
          </div>
        </div>
        {image.alt.trim() && <p id={descriptionId} hidden={!showAlt} data-photo-description
          className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-sm text-muted-foreground">{image.alt}</p>}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : message ? (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        ) : null}
    </>
  );
}
