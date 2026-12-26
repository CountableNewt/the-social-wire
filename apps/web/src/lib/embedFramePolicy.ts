function ipv4Parts(h: string): [number, number, number, number] | null {
  const re = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const m = re.exec(h);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if ([a, b, c, d].some((x) => x > 255)) return null;
  return [a, b, c, d];
}

/** Hostnames blocked for SSRF-lite embed probing (localhost, RFC1918/link-local, `.local`). */
export function isBlockedEmbedProbeHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (!h) return true;
  if (h === "localhost") return true;
  if (h.endsWith(".localhost")) return true;
  if (h.endsWith(".local")) return true;

  if (h === "[::1]" || h === "::1") return true;

  const v4 = ipv4Parts(h);
  if (v4) {
    const [a, b] = v4;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  const metadataLike =
    h.endsWith(".internal") ||
    h.endsWith(".lan") ||
    h === "metadata.google.internal" ||
    h.endsWith(".metadata.google.internal");
  if (metadataLike) return true;

  return false;
}
