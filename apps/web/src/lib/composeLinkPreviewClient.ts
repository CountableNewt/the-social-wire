import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { socialWireXrpc } from "@/lib/socialWireXrpc";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";

/** `app.thesocialwire.publication.getLinkPreview` output; verified Standard.site text wins over scraped tags. */
export type LinkPreview = { title?: string; description?: string; image?: string; siteName?: string };

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;

export function parseLinkPreview(value: unknown): LinkPreview | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const rawImage = text(row.image);
  const image = rawImage && URL.canParse(rawImage) && new URL(rawImage).protocol === "https:" ? rawImage : undefined;
  const preview: LinkPreview = {
    ...(text(row.title) ? { title: text(row.title) } : {}),
    ...(text(row.description) ? { description: text(row.description) } : {}),
    ...(image ? { image } : {}),
    ...(text(row.siteName) ? { siteName: text(row.siteName) } : {}),
  };
  return preview.title || preview.description || preview.image ? preview : null;
}

/** Link-card metadata from the AppView; null when the page has none. */
export async function fetchLinkPreview(session: OAuthSession, url: string, signal?: AbortSignal): Promise<LinkPreview | null> {
  const response = await gatewayFetch(session, `${socialWireXrpc.getLinkPreview}?${new URLSearchParams({ url })}`, { signal });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error("Link preview is temporarily unavailable.");
  return parseLinkPreview(await response.json());
}

export function composeLinkPreview(preview: LinkPreview | null, requestedUrl: string): ComposeLinkPreview | null {
  if (!preview) return null;
  return { uri: requestedUrl, title: preview.title ?? new URL(requestedUrl).hostname, description: preview.description ?? "", ...(preview.image ? { image: preview.image } : {}) };
}

export async function fetchComposeLinkPreview(session: OAuthSession, url: string, signal?: AbortSignal): Promise<ComposeLinkPreview | null> {
  return composeLinkPreview(await fetchLinkPreview(session, url, signal), url);
}
