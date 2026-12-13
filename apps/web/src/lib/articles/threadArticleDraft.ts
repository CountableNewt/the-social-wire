import type { ComposerPhoto } from "@/lib/composerMedia";
import type { ThreadSegment } from "@/lib/blueskyThreadClient";
import { saveArticleDraft } from "./articleDraftStorage";
import type { ArticleDraft } from "./articleDraftTypes";
import { validateArticleDraftPayload } from "./articleDraftValidation";

const words = new Intl.Segmenter(undefined, { granularity: "word" });

export function threadWordCount(segments: readonly Pick<ThreadSegment, "text">[]) {
  let count = 0;
  for (const { text } of segments) {
    for (const part of words.segment(text)) if (part.isWordLike) count++;
  }
  return count;
}

export function canTransferPhoto(photo: ComposerPhoto) {
  return photo.status === "ready" && !!photo.blob?.size && !!photo.width && !!photo.height &&
    ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(photo.blob.type);
}

export function keepsThreadBackup(segments: readonly ThreadSegment[]) {
  return segments.some(({ media, quoteTo, replyTo, unavailableDraftMedia, nativeDraftPost, linkPreview, text, removedLinkUrl }) =>
    !!quoteTo || !!replyTo || unavailableDraftMedia || (media && (media.kind !== "photos" || !media.photos.every(canTransferPhoto))) ||
    (nativeDraftPost?.embedImages?.length ?? 0) > (media?.kind === "photos" ? media.photos.length : 0) ||
    !!nativeDraftPost?.embedVideos?.length || !!nativeDraftPost?.embedRecords?.length ||
    nativeDraftPost?.embedExternals?.some(({ uri }) => !text.includes(uri) && uri !== removedLinkUrl && uri !== linkPreview?.uri));
}

export function createThreadArticleDraft(ownerDid: string, segments: readonly ThreadSegment[], contextUrl?: string) {
  const now = new Date().toISOString();
  const assets: NonNullable<ArticleDraft["assets"]> = [];
  const files = new Map<string, Blob>();
  const paragraphs: string[] = contextUrl ? [contextUrl] : [];
  for (const segment of segments) {
    if (segment.text.trim()) paragraphs.push(segment.text);
    const link = segment.linkPreview?.uri;
    if (link && link !== segment.removedLinkUrl && !segment.text.includes(link) && /^https?:\/\//i.test(link)) paragraphs.push(link);
    if (segment.media?.kind !== "photos") continue;
    for (const photo of segment.media.photos) {
      if (!canTransferPhoto(photo) || !photo.blob || !photo.width || !photo.height) continue;
      const id = crypto.randomUUID();
      files.set(id, photo.blob);
      assets.push({ id, name: photo.name, alt: photo.alt, mimeType: photo.blob.type, width: photo.width, height: photo.height });
      paragraphs.push(`![](article-asset://${id})`);
    }
  }
  const draft = {
    id: crypto.randomUUID(), title: "", markdown: paragraphs.join("\n\n"), tags: [], excerpt: "",
    path: "", publicationUri: "", createdAt: now, updatedAt: now, assets, revision: 0,
  };
  validateArticleDraftPayload(draft);
  return saveArticleDraft(ownerDid, draft, files);
}
