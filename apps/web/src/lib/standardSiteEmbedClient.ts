import { articleContentLabelFields } from "@/lib/articleContentLabels";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { socialWireXrpc } from "@/lib/socialWireXrpc";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import { parseAtUri } from "@/lib/atprotoClient";

export interface StandardSiteTheme {
  background?: string;
  foreground?: string;
  accent?: string;
  accentForeground?: string;
  headingFont?: string;
  bodyFont?: string;
}

export interface StandardSiteEmbed {
  contentLabels?: string[];
  documentUri: string;
  publicationUri: string;
  publicationName: string;
  publicationUrl: string;
  publicationIconUrl?: string;
  articleUrl: string;
  title: string;
  description?: string;
  authorDid: string;
  theme?: StandardSiteTheme;
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const FONT_NAME_PATTERN = /^[a-zA-Z0-9 _-]{1,100}$/;

function parseThemeColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function parseThemeFont(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return FONT_NAME_PATTERN.test(trimmed) ? trimmed : undefined;
}

function parseStandardSiteTheme(value: unknown): StandardSiteTheme | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const theme: StandardSiteTheme = {};
  const background = parseThemeColor(raw.background);
  const foreground = parseThemeColor(raw.foreground);
  const accent = parseThemeColor(raw.accent);
  const accentForeground = parseThemeColor(raw.accentForeground);
  const headingFont = parseThemeFont(raw.headingFont);
  const bodyFont = parseThemeFont(raw.bodyFont);
  if (background) theme.background = background;
  if (foreground) theme.foreground = foreground;
  if (accent) theme.accent = accent;
  if (accentForeground) theme.accentForeground = accentForeground;
  if (headingFont) theme.headingFont = headingFont;
  if (bodyFont) theme.bodyFont = bodyFont;
  return Object.keys(theme).length > 0 ? theme : undefined;
}

export function parseStandardSiteEmbed(value: unknown): StandardSiteEmbed | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  for (const key of ["documentUri", "publicationUri", "publicationName", "publicationUrl", "articleUrl", "title", "authorDid"]) {
    if (typeof row[key] !== "string" || !row[key]) return null;
  }
  if (!["site.standard.document", "site.standard.entry"].includes(parseAtUri(row.documentUri as string)?.collection ?? "") ||
      parseAtUri(row.publicationUri as string)?.collection !== "site.standard.publication") return null;
  for (const key of ["articleUrl", "publicationUrl"]) {
    try {
      const url = new URL(row[key] as string);
      if (url.protocol !== "https:" || url.username || url.password) return null;
    } catch { return null; }
  }
  if (row.description !== undefined && typeof row.description !== "string") return null;
  const { contentLabels, publicationIconUrl, theme: rawTheme, ...metadata } = row;
  const icon = typeof publicationIconUrl === "string" && URL.canParse(publicationIconUrl) &&
    new URL(publicationIconUrl).protocol === "https:" ? publicationIconUrl : undefined;
  const theme = parseStandardSiteTheme(rawTheme);
  return {
    ...metadata,
    ...(icon ? { publicationIconUrl: icon } : {}),
    ...(theme ? { theme } : {}),
    ...articleContentLabelFields(contentLabels),
  } as unknown as StandardSiteEmbed;
}

export async function fetchStandardSiteEmbed(session: OAuthSession, url: string, signal?: AbortSignal): Promise<StandardSiteEmbed | null> {
  const response = await gatewayFetch(session, `${socialWireXrpc.getArticleEmbed}?${new URLSearchParams({ url })}`, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Article details are temporarily unavailable.");
  const metadata = parseStandardSiteEmbed(await response.json());
  if (!metadata) throw new Error("Invalid article details.");
  return metadata;
}
