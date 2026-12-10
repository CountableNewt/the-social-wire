import { RichText } from "@atproto/api";
import { TID } from "@atproto/common-web";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createOAuthAgent } from "@/lib/atprotoClient";
import { uploadBlueskyVideo } from "@/lib/blueskyVideoUpload";
import type { PodcastEpisode, PodcastShow } from "./types";

export const PODCAST_CLIP = "app.thesocialwire.podcast.clip";
export const MAX_CLIP_AUDIO_BYTES = 20_000_000;

export type PublishClipInput = {
  session: OAuthSession;
  episode: PodcastEpisode;
  show: Pick<PodcastShow, "id" | "title" | "artworkUrl" | "feedUrl" | "visibility">;
  startSeconds: number;
  endSeconds: number;
  title: string;
  text?: string;
  transcript?: string[];
  audio: Blob;
  /** When present, also posts the clip to Bluesky as a video. */
  video?: Blob;
  onProgress?: (status: string) => void;
};

export type PublishedClip = { uri: string; rkey: string; postUri?: string };

/** The share page for a published clip on this deployment. */
export function clipShareUrl(origin: string, did: string, rkey: string): string {
  return `${origin}/clips/${encodeURIComponent(did)}/${encodeURIComponent(rkey)}`;
}

/**
 * Publishes a clip to the viewer's own repository. Private shows never expose
 * their feed, catalog IDs or episode audio URL; only the titles the viewer
 * chose to share and the clip audio itself are written.
 */
export async function publishPodcastClip(input: PublishClipInput): Promise<PublishedClip> {
  const { session, episode, show } = input;
  const title = input.title.trim();
  if (!title) throw new Error("Give The Clip A Title.");
  if (new RichText({ text: title }).graphemeLength > 300) throw new Error("Clip Titles Can Be At Most 300 Characters.");
  if (input.audio.size > MAX_CLIP_AUDIO_BYTES) throw new Error("This Clip Is Too Large To Publish.");
  const agent = createOAuthAgent(session);
  const isPrivate = show.visibility === "private" || episode.visibility === "private";
  const rkey = TID.nextStr();
  input.onProgress?.("Uploading Audio…");
  const { data: blob } = await agent.com.atproto.repo.uploadBlob(input.audio, { encoding: input.audio.type || "audio/mp4" });

  let postUri: string | undefined;
  if (input.video) {
    input.onProgress?.("Preparing Bluesky Video…");
    const video = await uploadBlueskyVideo({ session, video: input.video, key: `podcast-clip:${rkey}`, onProgress: input.onProgress });
    const text = input.text?.trim() || title;
    const rich = new RichText({ text });
    await rich.detectFacets(agent);
    const { data } = await agent.com.atproto.repo.createRecord({
      repo: session.did, collection: "app.bsky.feed.post",
      record: {
        $type: "app.bsky.feed.post", text: rich.text, ...(rich.facets?.length ? { facets: rich.facets } : {}),
        embed: { $type: "app.bsky.embed.video", video, alt: `${title} — ${show.title}`.slice(0, 1000), aspectRatio: { width: 1, height: 1 } },
        createdAt: new Date().toISOString(),
      },
    });
    postUri = data.uri;
  }

  input.onProgress?.("Publishing Clip…");
  const record = {
    $type: PODCAST_CLIP,
    show: { title: show.title, ...(!isPrivate ? { id: show.id, ...(show.feedUrl ? { feedUrl: show.feedUrl } : {}) } : {}), ...(show.artworkUrl && !isPrivate ? { artworkUrl: show.artworkUrl } : {}) },
    episode: { title: episode.title, ...(!isPrivate ? { id: episode.id, ...(episode.guid ? { guid: episode.guid } : {}) } : {}), publishedAt: episode.publishedAt },
    startMs: Math.round(input.startSeconds * 1000),
    endMs: Math.round(input.endSeconds * 1000),
    title,
    ...(input.text?.trim() ? { text: input.text.trim() } : {}),
    ...(input.transcript?.length ? { transcript: input.transcript.slice(0, 200).map(line => line.slice(0, 1000)) } : {}),
    audio: blob.blob,
    ...(postUri ? { postUri } : {}),
    createdAt: new Date().toISOString(),
  };
  const { data } = await agent.com.atproto.repo.createRecord({ repo: session.did, collection: PODCAST_CLIP, rkey, record });
  return { uri: data.uri, rkey, ...(postUri ? { postUri } : {}) };
}

/** The viewer's published clips, newest first. */
export async function listPublishedClips(session: OAuthSession, limit = 50): Promise<{ uri: string; rkey: string; title: string; showTitle: string; episodeTitle: string; createdAt: string }[]> {
  const agent = createOAuthAgent(session);
  const { data } = await agent.com.atproto.repo.listRecords({ repo: session.did, collection: PODCAST_CLIP, limit, reverse: false });
  return data.records.flatMap(row => {
    const value = row.value as Record<string, unknown>;
    const show = value.show as Record<string, unknown> | undefined, episode = value.episode as Record<string, unknown> | undefined;
    if (typeof value.title !== "string" || typeof value.createdAt !== "string") return [];
    return [{ uri: row.uri, rkey: row.uri.split("/").at(-1)!, title: value.title, showTitle: String(show?.title ?? ""), episodeTitle: String(episode?.title ?? ""), createdAt: value.createdAt }];
  });
}

export async function deletePublishedClip(session: OAuthSession, rkey: string): Promise<void> {
  await createOAuthAgent(session).com.atproto.repo.deleteRecord({ repo: session.did, collection: PODCAST_CLIP, rkey });
}
