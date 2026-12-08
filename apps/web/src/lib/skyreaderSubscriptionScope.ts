export const SKYREADER_SPACE_TYPE = "app.skyreader.space.subscriptions";
export const SKYREADER_SUBSCRIPTION = "app.skyreader.feed.subscription";
export const SKYREADER_SPACE_SCOPE = `space:${SKYREADER_SPACE_TYPE}?skey=self&collection=${SKYREADER_SUBSCRIPTION}&action=read&action=create&action=update&action=delete&manage=create`;
export type SkyreaderDestination = "private" | "public";

export function skyreaderRecordSource(uri: string, did: string) {
  const spaces = {
    public: `at://${did}`,
    private: `at:space/${did}/${SKYREADER_SPACE_TYPE}/self/${did}`,
    historical: `at:space/${did}/app.thesocialwire.personal/self/${did}`,
  } as const;
  for (const [source, base] of Object.entries(spaces)) {
    const prefix = `${base}/${SKYREADER_SUBSCRIPTION}/`;
    if (!uri.startsWith(prefix)) continue;
    const rkey = uri.slice(prefix.length);
    if (/^[a-zA-Z0-9._~:-]{1,512}$/.test(rkey) && rkey !== "." && rkey !== "..") {
      return { source: source as keyof typeof spaces, rkey };
    }
  }
  return null;
}

/** Skyreader excludes feeds whose URL is itself a credential, including in its private Space. */
export function assertShareableFeedUrl(value: string) {
  const url = new URL(value);
  const secret = /(?:token|passw(?:or)?d|secret|credential|signature|api.?key|access.?key|private.?key|^auth$|^key$|^sig$)/i;
  const jwt = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      [...url.searchParams].some(([key, value]) => secret.test(key) || jwt.test(value)) || jwt.test(url.pathname) ||
      (url.hash && (secret.test(url.hash) || jwt.test(url.hash))) ||
      /\/(?:token|private|secret|api[_-]?key|auth)\/[^/]+/i.test(url.pathname) ||
      /\/[a-f\d]{32,}(?:[/.]|$)/i.test(url.pathname)) {
    throw new Error("Skyreader cannot store password-protected or token-bearing feed URLs. Choose a public RSS feed URL.");
  }
}

export function subscriptionRecordLabel(uri: string) {
  if (uri.startsWith("at://")) return "Public Repository";
  return uri.includes(`/${SKYREADER_SPACE_TYPE}/self/`) ? "Private Skyreader" : "Private Social Wire";
}

export function subscriptionRecordOptions(publication: {subscriptionPublicationId?: string; subscriptionRecordUris?: string[]}) {
  const uris = [...new Set([publication.subscriptionPublicationId, ...(publication.subscriptionRecordUris ?? [])].filter((uri): uri is string => !!uri))];
  const labels = uris.map(subscriptionRecordLabel);
  return uris.map((uri, index) => ({
    uri, label: labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index]) ? labels[index] : `${labels[index]} (${uri.split("/").at(-1)})`,
  }));
}
