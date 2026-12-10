import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PodcastArtwork } from "@/components/Podcasts/PodcastArtwork";
import { loadPublicClip } from "@/lib/podcasts/publicClip";
import { formatPodcastTime } from "@/lib/podcasts/time";

type Props = { params: Promise<{ did: string; rkey: string }> };

async function clipFor(params: Props["params"]) {
  const { did, rkey } = await params;
  return loadPublicClip(decodeURIComponent(did), decodeURIComponent(rkey));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const clip = await clipFor(params);
  if (!clip) return { title: "Clip Not Found" };
  const description = `${clip.showTitle} — ${clip.episodeTitle}`;
  return {
    title: clip.title, description,
    openGraph: { title: clip.title, description, type: "music.song", audio: [{ url: clip.audioUrl, type: clip.audioMimeType }], ...(clip.artworkUrl ? { images: [clip.artworkUrl] } : {}) },
    twitter: { card: clip.artworkUrl ? "summary_large_image" : "summary", title: clip.title, description },
  };
}

/** Public share page for a clip published to its author's repository. */
export default async function PodcastClipPage({ params }: Props) {
  const clip = await clipFor(params);
  if (!clip) notFound();
  const length = (clip.endMs - clip.startMs) / 1000;
  return <main className="mx-auto flex min-h-svh w-full max-w-xl flex-col gap-6 px-4 py-10">
    <header className="flex gap-4">
      <PodcastArtwork src={clip.artworkUrl} className="size-24 sm:size-32" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted-foreground">{clip.showTitle}</p>
        <h1 className="text-xl font-semibold leading-snug">{clip.title}</h1>
        <p className="text-sm text-muted-foreground">{clip.episodeTitle} · From {formatPodcastTime(clip.startMs / 1000)} · {formatPodcastTime(length)}</p>
      </div>
    </header>
    <audio controls preload="metadata" src={clip.audioUrl} className="w-full" aria-label={`Play ${clip.title}`} />
    {clip.text ? <p className="whitespace-pre-wrap text-sm">{clip.text}</p> : null}
    {clip.transcript.length ? <section aria-labelledby="clip-transcript" className="flex flex-col gap-2">
      <h2 id="clip-transcript" className="text-sm font-semibold">Transcript</h2>
      <p className="whitespace-pre-wrap text-sm text-muted-foreground">{clip.transcript.join("\n")}</p>
    </section> : null}
    <footer className="text-xs text-muted-foreground">Shared with The Social Wire. The clip is stored in its author&apos;s account.</footer>
  </main>;
}
