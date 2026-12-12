/** oEmbed response shape and presentation helpers. */

export type OEmbedType = "photo" | "video" | "link" | "rich";

export type OEmbedResponse = {
  type: OEmbedType;
  version?: string;
  title?: string;
  author_name?: string;
  provider_name?: string;
  provider_url?: string;
  cache_age?: number;
  thumbnail_url?: string;
  thumbnail_width?: number;
  thumbnail_height?: number;
  url?: string;
  width?: number;
  height?: number;
  html?: string;
};

const VIDEO_EMBED_HOST_SUFFIXES = [
  "youtube.com",
  "youtube-nocookie.com",
  "vimeo.com",
  "tiktok.com",
  "twitch.tv",
  "dailymotion.com",
  "loom.com",
];

export function extractIframeSrcFromEmbedHtml(html: string): string | null {
  const m = html.match(/<iframe\b[^>]*\bsrc=(["'])([^"']+)\1/i);
  return m?.[2]?.trim() ?? null;
}

export function isVideoEmbedIframeSrc(src: string): boolean {
  try {
    const host = new URL(src).hostname.replace(/^www\./i, "").toLowerCase();
    return VIDEO_EMBED_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

/** Layout hint for provider HTML — article iframes should fill the reader pane. */
export function oEmbedHtmlLayout(html: string): "video" | "article" {
  const src = extractIframeSrcFromEmbedHtml(html);
  if (src && isVideoEmbedIframeSrc(src)) {
    return "video";
  }
  return "article";
}
