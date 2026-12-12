import { socialWireApiOrigin } from "@/lib/socialWireApiOrigin";
import type { PodcastPublicClip } from "./types";

const DID = /^did:[a-z]+:[a-zA-Z0-9._:%-]{1,2048}$/;
const RKEY = /^[a-zA-Z0-9._~:-]{1,512}$/;

/** Reads a published clip through the AppView's public endpoint; null when missing or invalid. */
export async function loadPublicClip(did: string, rkey: string): Promise<PodcastPublicClip | null> {
  if (!DID.test(did) || !RKEY.test(rkey) || rkey === "." || rkey === "..") return null;
  const uri = `at://${did}/app.thesocialwire.podcast.clip/${rkey}`;
  try {
    const response = await fetch(`${socialWireApiOrigin()}/xrpc/app.thesocialwire.podcast.getPublicClip?${new URLSearchParams({ uri })}`, {
      next: { revalidate: 300 }, signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const body = await response.json() as { clip?: PodcastPublicClip };
    const clip = body.clip;
    return clip && clip.uri === uri && typeof clip.audioUrl === "string" && clip.audioUrl.startsWith("https://") ? clip : null;
  } catch { return null; }
}
