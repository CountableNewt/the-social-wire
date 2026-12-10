"use client";

import { BlobRef, jsonToLex, type AppBskyEmbedVideo } from "@atproto/api";
import { useEffect, useRef, useState } from "react";
import { resolveProfilePDS } from "@/lib/profileLinks";

const MAX_CAPTION_BYTES = 20_000;

async function loadCaption(did: string, cid: string, signal: AbortSignal) {
  const url = new URL("/xrpc/com.atproto.sync.getBlob", await resolveProfilePDS(did, signal));
  url.search = new URLSearchParams({ did, cid }).toString();
  const res = await fetch(url, { credentials: "omit", signal });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > MAX_CAPTION_BYTES) {
    await res.body?.cancel();
    throw new Error("Caption unavailable");
  }
  const bytes = new Uint8Array(MAX_CAPTION_BYTES);
  const reader = res.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        throw new Error("Caption too large");
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob([bytes.subarray(0, size)], { type: "text/vtt" });
}

function CaptionTrack({ authorDid, cid, lang }: { authorDid: string; cid: string; lang: string }) {
  const ref = useRef<HTMLTrackElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = ref.current;
    const video = element?.parentElement as HTMLVideoElement | null;
    if (!element || !video?.textTracks?.addEventListener) return;
    const controller = new AbortController();
    let url: string | undefined;
    let started = false;
    async function loadIfSelected() {
      if (started || !element?.track || element.track.mode === "disabled") return;
      started = true;
      try {
        const blob = await loadCaption(authorDid, cid, controller.signal);
        if (controller.signal.aborted) return;
        // A same-origin blob track works without changing CORS mode on the video.
        url = URL.createObjectURL(blob);
        element.src = url;
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    video.textTracks.addEventListener("change", loadIfSelected);
    void loadIfSelected();
    return () => {
      controller.abort();
      video.textTracks.removeEventListener("change", loadIfSelected);
      if (url) URL.revokeObjectURL(url);
    };
  }, [authorDid, cid]);
  return failed ? null : <track ref={ref} kind="captions" srcLang={lang} label={lang} />;
}

export function SocialVideoCaptionTracks({ authorDid, captions }: {
  authorDid: string;
  captions: AppBskyEmbedVideo.Caption[];
}) {
  const languages = new Set<string>();
  return captions.slice(0, 20).map(({ lang, file }) => {
    if (!lang || languages.has(lang) || file?.mimeType !== "text/vtt" || file.size <= 0 || file.size > MAX_CAPTION_BYTES) return null;
    // SDK responses carry BlobRef objects, while persisted feeds use $link JSON.
    let blob: unknown;
    try { blob = file instanceof BlobRef ? file : jsonToLex(file); } catch { return null; }
    if (!(blob instanceof BlobRef)) return null;
    const cid = blob.ref.toString();
    languages.add(lang);
    return <CaptionTrack key={`${authorDid}:${lang}:${cid}`} authorDid={authorDid} lang={lang} cid={cid} />;
  });
}
