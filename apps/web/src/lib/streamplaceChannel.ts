import { isValidDid, isValidHandle } from "@atproto/syntax";

/** Only channel pages on the hosted node have a known playback contract. */
export function streamplaceChannelFromUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.origin !== "https://stream.place" || url.username || url.password) return undefined;
    const identifier = decodeURIComponent(/^\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? "");
    if (/^did:(plc|web):/.test(identifier) && isValidDid(identifier)) return identifier;
    const handle = identifier.toLowerCase();
    return isValidHandle(handle) ? handle : undefined;
  } catch {
    return undefined;
  }
}
