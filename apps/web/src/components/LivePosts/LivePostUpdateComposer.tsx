"use client";

/* eslint-disable @next/next/no-img-element -- Local attachments use temporary object URLs. */
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Video } from "lucide-react";
import { AppBskyFeedPost, RichText } from "@atproto/api";
import { useAuth } from "@/hooks/useAuth";
import { useComposeLinkPreview } from "@/hooks/useComposeLinkPreview";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { livePostText } from "@/lib/livePosts/livePostContent";
import type { LiveEvent } from "@/lib/livePosts/livePostTypes";
import { validateLiveUpdateAttachments, type LiveUpdateAttachmentsDraft } from "@/lib/livePosts/livePostMedia";
import { handlePostComposerShortcut } from "@/lib/postComposerShortcut";
import { livePostErrorMessage } from "@/lib/livePosts/livePostErrorMessage";
import { SocialComposerCharRing } from "@/components/Social/Composer/SocialComposerCharRing";
import { SocialComposerFolio } from "@/components/Social/Composer/SocialComposerFolio";
import { SocialComposeLinkCard } from "@/components/Social/SocialComposeLinkCard";
import { SocialGifPicker } from "@/components/Social/SocialGifPicker";
import { SocialMarkdownComposer } from "@/components/Social/SocialMarkdownComposer";
import { Button } from "@/components/ui/button";

type Props = {
  event: LiveEvent;
  text: string;
  onTextChange: (value: string) => void;
  attachments: LiveUpdateAttachmentsDraft;
  onAttachmentsChange: (value: LiveUpdateAttachmentsDraft) => void;
  pending: boolean;
  failure?: string;
  onPublish: (linkPreview?: ComposeLinkPreview) => Promise<void> | void;
};

function AttachmentPreview({ file, alt, video = false }: { file: Blob; alt: string; video?: boolean }) {
  const imageElement = useRef<HTMLImageElement>(null);
  const videoElement = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const next = URL.createObjectURL(file);
    const element = video ? videoElement.current : imageElement.current;
    if (element) element.src = next;
    return () => { element?.removeAttribute("src"); URL.revokeObjectURL(next); };
  }, [file, video]);
  return video ? <video ref={videoElement} controls aria-label={alt || "Video Preview"} className="max-h-56 rounded-lg" /> : <img ref={imageElement} alt={alt} className="max-h-40 rounded-lg object-contain" />;
}

export function LivePostUpdateComposer({ event, text, onTextChange, attachments, onAttachmentsChange, pending, failure, onPublish }: Props) {
  const { getOAuthSession } = useAuth();
  const session = getOAuthSession?.();
  const [resolving, setResolving] = useState(false);
  const [localError, setLocalError] = useState<string>();
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const publishing = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const images = attachments.images ?? [];
  const hasMedia = !!(images.length || attachments.video || attachments.gif);
  const link = useComposeLinkPreview(text, session, !hasMedia);
  const busy = pending || resolving;
  const blueskyText = livePostText(`${event.title}\n\n${text}`, event.tags);
  const validText = event.destination === "blog" || AppBskyFeedPost.validateRecord({ $type: "app.bsky.feed.post", text: blueskyText, createdAt: new Date().toISOString() }).success;
  const gifValid = !attachments.gif || (() => { try { return new URL(attachments.gif.url).protocol === "https:"; } catch { return false; } })();
  let attachmentError: string | undefined;
  try { validateLiveUpdateAttachments(attachments); } catch (error) { attachmentError = error instanceof Error ? error.message : "Check Your Attachments."; }
  const valid = (!!text.trim() || hasMedia) && validText && gifValid && !attachmentError && !event.endedAt;
  const graphemeCount = new RichText({ text: blueskyText }).graphemeLength;

  function change(value: LiveUpdateAttachmentsDraft) {
    setLocalError(undefined);
    onAttachmentsChange(value);
  }
  async function publish() {
    if (busy || publishing.current || !valid) return;
    publishing.current = true;
    setResolving(true);
    setLocalError(undefined);
    try {
      const preview = hasMedia ? undefined : link.needsResolution ? await link.resolve() : link.preview;
      if (!mounted.current) return;
      await onPublish(preview);
    } catch (error) { if (mounted.current) setLocalError(livePostErrorMessage(error)); }
    finally { publishing.current = false; if (mounted.current) setResolving(false); }
  }
  return <form aria-label="Live Update Composer" className="mb-6" onKeyDown={handlePostComposerShortcut} onSubmit={submit => { submit.preventDefault(); void publish(); }}>
    <SocialComposerFolio
      header={
        <>
          <span className="text-xs font-semibold text-foreground">Live Update</span>
          <span className="text-xs text-muted-foreground">{event.destination === "blog" ? "Appends a Timestamped Article Entry" : "Title and Hashtags Are Included in Each Post"}</span>
        </>
      }
      footer={
        <>
          <fieldset disabled={busy} className="flex flex-wrap items-center gap-1.5">
            <legend className="sr-only">Attachments</legend>
            <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors ${images.length ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-card hover:text-foreground"} ${busy || !!attachments.video || !!attachments.gif || images.length >= 4 ? "pointer-events-none opacity-45" : ""}`}>
              <ImagePlus aria-hidden="true" className="size-4" />
              <span>Add Images{images.length ? ` (${images.length}/4)` : ""}</span>
              <input ref={imageInput} aria-label="Add Images" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || !!attachments.video || !!attachments.gif || images.length >= 4} className="sr-only" onChange={input => {
                const files = Array.from(input.target.files ?? []);
                input.target.value = "";
                if (images.length + files.length > 4) { setLocalError("Choose Up to Four Images."); return; }
                if (files.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type))) { setLocalError("Choose JPEG, PNG, or WebP Images."); return; }
                change({ images: [...images, ...files.map(file => ({ file, alt: "" }))] });
              }} />
            </label>
            <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors ${attachments.video ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-card hover:text-foreground"} ${busy || hasMedia ? "pointer-events-none opacity-45" : ""}`}>
              <Video aria-hidden="true" className="size-4" />
              <span>Add Video</span>
              <input ref={videoInput} aria-label="Add Video" type="file" accept="video/mp4" disabled={busy || hasMedia} className="sr-only" onChange={input => {
                const file = input.target.files?.[0];
                input.target.value = "";
                if (!file) return;
                if (file.type !== "video/mp4") { setLocalError("Choose an MP4 Video."); return; }
                change({ video: { file, alt: "" } });
              }} />
            </label>
            <button type="button" disabled={busy || hasMedia} onClick={() => change({ gif: { url: "", alt: "" } })} className={`inline-flex items-center rounded-full px-2.5 py-1.5 text-xs font-semibold tracking-wide transition-colors disabled:opacity-45 ${attachments.gif ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-card hover:text-foreground"}`}>Add GIF</button>
            {session ? <button type="button" disabled={busy || hasMedia} onClick={() => setGifPickerOpen(true)} className="inline-flex items-center rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-45">Browse GIFs</button> : null}
          </fieldset>
          <div className="ml-auto flex items-center gap-2.5">
            {event.destination !== "blog" ? <SocialComposerCharRing count={graphemeCount} suffix="Including Title and Hashtags" /> : null}
            <Button type="submit" className="rounded-full px-4" disabled={busy || !valid}>{busy ? "Publishing…" : failure || localError ? "Retry Publish" : "Publish Update"}</Button>
          </div>
        </>
      }
    >
      <SocialMarkdownComposer label="Update" value={text} onChange={onTextChange} disabled={busy} rows={5} placeholder="What Is Happening?" />
      {images.map((image, index) => <section key={index} aria-label={`Image ${index + 1}`} className="space-y-2 rounded-xl border border-border/75 bg-muted/30 p-3">
        <AttachmentPreview file={image.file} alt={image.alt} />
        <label className="flex flex-col gap-1 text-xs font-medium">Image {index + 1} Alt Text<input value={image.alt} disabled={busy} maxLength={2000} onChange={input => change({ images: images.map((value, position) => position === index ? { ...value, alt: input.target.value } : value) })} className="rounded-lg border bg-background px-2.5 py-1.5 text-sm font-normal" /></label>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => change({ images: images.filter((_, position) => position !== index) })}>Remove Image {index + 1}</Button>
      </section>)}
      {attachments.video ? <section aria-label="Video Attachment" className="space-y-2 rounded-xl border border-border/75 bg-muted/30 p-3">
        <AttachmentPreview file={attachments.video.file} alt={attachments.video.alt} video />
        <label className="flex flex-col gap-1 text-xs font-medium">Video Alt Text<input value={attachments.video.alt} disabled={busy} maxLength={10000} onChange={input => change({ video: { ...attachments.video!, alt: input.target.value } })} className="rounded-lg border bg-background px-2.5 py-1.5 text-sm font-normal" /></label>
        <p className="text-xs text-muted-foreground">Alt Text: Up to 1,000 Characters and 10,000 UTF-8 Bytes.</p>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => change({})}>Remove Video</Button>
      </section> : null}
      {attachments.gif ? <section aria-label="GIF Attachment" className="space-y-2 rounded-xl border border-border/75 bg-muted/30 p-3">
        {!attachmentError && gifValid ? <img src={attachments.gif.url} alt={attachments.gif.alt} className="max-h-56 rounded-lg object-contain" /> : null}
        <label className="flex flex-col gap-1 text-xs font-medium">GIF URL<input type="url" placeholder="https://…" value={attachments.gif.url} disabled={busy} onChange={input => change({ gif: { ...attachments.gif!, url: input.target.value } })} className="rounded-lg border bg-background px-2.5 py-1.5 text-sm font-normal" /></label>
        <label className="flex flex-col gap-1 text-xs font-medium">GIF Alt Text<input value={attachments.gif.alt} disabled={busy} maxLength={2000} onChange={input => change({ gif: { ...attachments.gif!, alt: input.target.value } })} className="rounded-lg border bg-background px-2.5 py-1.5 text-sm font-normal" /></label>
        {!gifValid ? <p role="status" className="text-xs text-destructive">Enter an HTTPS GIF URL.</p> : null}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => change({})}>Remove GIF</Button>
      </section> : null}
      <SocialComposeLinkCard {...link} disabled={busy} />
      {text.trim() && !validText ? <p role="status" className="text-xs text-destructive">This update exceeds Bluesky’s post limit, including its title and hashtags.</p> : null}
      {attachmentError ? <p role="status" className="text-xs text-destructive">{attachmentError}</p> : null}
      {localError ?? failure ? <p role="alert" className="text-sm text-destructive">{localError ?? failure}</p> : null}
    </SocialComposerFolio>
    {gifPickerOpen && session ? <SocialGifPicker session={session} onClose={() => setGifPickerOpen(false)} onSelect={asset => { change({ gif: { url: asset.url, alt: asset.title || "" } }); setGifPickerOpen(false); }} /> : null}
  </form>;
}
