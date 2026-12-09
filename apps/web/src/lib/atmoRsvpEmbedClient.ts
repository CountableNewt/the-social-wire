import { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createOAuthAgent } from "@/lib/atprotoClient";
import { getAtprotoNetwork, isIsolatedAtprotoNetwork } from "@/lib/atprotoNetwork";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";

const ATMO_ORIGIN = "https://atmo.rsvp";
const EVENT = "community.lexicon.calendar.event";
const RSVP = "community.lexicon.calendar.rsvp";
const ATTENDEE_PAGE_LIMIT = 200;

export type AtmoRsvpStatus = "going" | "interested";

export type AtmoRsvpAttendee = {
  did: string;
  displayName?: string;
  avatarUrl?: string;
  status: AtmoRsvpStatus;
};

export type AtmoRsvpEventMode = "virtual" | "inperson" | "hybrid";

export type AtmoRsvpViewerResponse = { status: AtmoRsvpStatus; rkey: string };

export type AtmoRsvpEmbedMetadata = {
  eventUri: string;
  eventCid: string;
  name: string;
  description?: string;
  startsAt?: string;
  endsAt?: string;
  location?: string;
  mode?: AtmoRsvpEventMode;
  /** First HTTPS link the host attached, such as a stream. */
  watchUrl?: string;
  /** Host-chosen Tailwind palette name from atmo.rsvp's event theme. */
  accentColor?: string;
  responseCount: number;
  followedAttendees: AtmoRsvpAttendee[];
  viewer?: AtmoRsvpViewerResponse;
};

type AtmoProfile = { did?: unknown; handle?: unknown; value?: { displayName?: unknown; avatar?: { ref?: { $link?: unknown } } } };
type AtmoRecord = { uri?: unknown; cid?: unknown; did?: unknown; value?: Record<string, unknown> };

/** `https://atmo.rsvp/p/{handle-or-did}/e/{rkey}` → event reference, else undefined. */
export function atmoRsvpEventReference(href: string): { actor: string; rkey: string } | undefined {
  try {
    const url = new URL(href);
    if (url.origin !== ATMO_ORIGIN) return undefined;
    const match = /^\/p\/([^/]+)\/e\/([a-zA-Z0-9._~:-]+)\/?$/.exec(url.pathname);
    if (!match) return undefined;
    const actor = decodeURIComponent(match[1]);
    return actor ? { actor, rkey: match[2] } : undefined;
  } catch {
    return undefined;
  }
}

export function isAtmoRsvpStatus(value: unknown): value is AtmoRsvpStatus {
  return value === "going" || value === "interested";
}

function statusFromToken(value: unknown): AtmoRsvpStatus | undefined {
  if (typeof value !== "string") return undefined;
  const status = value.slice(value.lastIndexOf("#") + 1);
  return isAtmoRsvpStatus(status) ? status : undefined;
}

function rkeyOf(uri: string): string | undefined {
  return /^at:\/\/[^/]+\/[^/]+\/([^/]+)$/.exec(uri)?.[1];
}

async function atmo(method: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
  const url = new URL(`/xrpc/${method}`, ATMO_ORIGIN);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { signal, credentials: "omit", redirect: "error", headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`atmo.rsvp request failed (${response.status}).`);
  return response.json();
}

/** Provider arrays can repeat a DID; keep the first profile. */
function profilesByDid(value: unknown): Map<string, AtmoProfile> {
  const profiles = new Map<string, AtmoProfile>();
  for (const profile of Array.isArray(value) ? value as AtmoProfile[] : []) {
    if (typeof profile?.did === "string" && profile.did && !profiles.has(profile.did)) profiles.set(profile.did, profile);
  }
  return profiles;
}

function attendee(did: string, status: AtmoRsvpStatus, profile: AtmoProfile | undefined): AtmoRsvpAttendee {
  const displayName = profile?.value?.displayName, handle = profile?.handle, cid = profile?.value?.avatar?.ref?.$link;
  const name = typeof displayName === "string" && displayName.trim() ? displayName.trim() : typeof handle === "string" ? handle : undefined;
  return {
    did, status,
    ...(name ? { displayName: name } : {}),
    ...(typeof cid === "string" && /^[a-z0-9]+$/.test(cid) && /^did:[a-z]+:[a-zA-Z0-9._:%-]+$/.test(did)
      ? { avatarUrl: `https://cdn.bsky.app/img/avatar_thumbnail/plain/${did}/${cid}@jpeg` }
      : {}),
  };
}

function datetime(value: unknown): string | undefined {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function location(value: unknown): string | undefined {
  const first = Array.isArray(value) ? value[0] as Record<string, unknown> | undefined : undefined;
  if (!first || typeof first !== "object") return undefined;
  const pieces = ["name", "street", "locality", "region", "country"]
    .map(key => first[key])
    .filter((piece): piece is string => typeof piece === "string" && !!piece.trim());
  return pieces.length ? pieces.join(", ") : undefined;
}

function mode(value: unknown): AtmoRsvpEventMode | undefined {
  const token = typeof value === "string" ? value.slice(value.lastIndexOf("#") + 1) : undefined;
  return token === "virtual" || token === "inperson" || token === "hybrid" ? token : undefined;
}

function watchUrl(value: unknown): string | undefined {
  for (const link of Array.isArray(value) ? value as { uri?: unknown }[] : []) {
    if (typeof link?.uri !== "string") continue;
    try {
      const url = new URL(link.uri);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch { /* skip malformed links */ }
  }
  return undefined;
}

function accentColor(value: unknown): string | undefined {
  const accent = (value as { accentColor?: unknown } | undefined)?.accentColor;
  return typeof accent === "string" && /^[a-z]+$/.test(accent) ? accent : undefined;
}

async function resolveActorDid(actor: string, signal?: AbortSignal): Promise<string> {
  if (/^did:(?:plc|web):[^/?#\s]+$/.test(actor)) return actor;
  const { data } = await new Agent(getAtprotoNetwork().handleResolver).com.atproto.identity.resolveHandle({ handle: actor }, { signal });
  return data.did;
}

async function attendees(eventUri: string, signal?: AbortSignal): Promise<AtmoRsvpAttendee[]> {
  const seen = new Set<string>(), result: AtmoRsvpAttendee[] = [];
  for (const status of ["going", "interested"] as const) {
    const page = await atmo("rsvp.atmo.rsvp.listRecords", {
      subjectUri: eventUri, status: `${RSVP}#${status}`, profiles: "true", limit: String(ATTENDEE_PAGE_LIMIT),
    }, signal) as { records?: AtmoRecord[]; profiles?: unknown };
    const profiles = profilesByDid(page.profiles);
    for (const record of page.records ?? []) {
      if (typeof record.did !== "string" || seen.has(record.did)) continue;
      seen.add(record.did);
      result.push(attendee(record.did, status, profiles.get(record.did)));
    }
  }
  return result;
}

async function viewerResponse(viewerDid: string, eventUri: string, signal?: AbortSignal): Promise<AtmoRsvpViewerResponse | undefined> {
  const page = await atmo("rsvp.atmo.rsvp.listRecords", { actor: viewerDid, subjectUri: eventUri }, signal) as { records?: AtmoRecord[] };
  const record = page.records?.find(row => typeof row.uri === "string" && row.uri.startsWith(`at://${viewerDid}/${RSVP}/`));
  const status = statusFromToken(record?.value?.status), rkey = typeof record?.uri === "string" ? rkeyOf(record.uri) : undefined;
  return status && rkey ? { status, rkey } : undefined;
}

/** Every DID the viewer follows, for "people you follow responded" context. */
export async function fetchViewerFollowedDids(session: OAuthSession, signal?: AbortSignal): Promise<Set<string>> {
  const agent = createAuthenticatedAppViewAgent(session), followed = new Set<string>(), cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const { data } = await agent.app.bsky.graph.getFollows({ actor: session.did, limit: 100, cursor }, { signal });
    for (const follow of data.follows) followed.add(follow.did);
    cursor = data.cursor && !cursors.has(data.cursor) ? data.cursor : undefined;
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return followed;
}

/** Event card metadata for an atmo.rsvp link, or undefined when it is not an event link. */
export async function fetchAtmoRsvpEmbed(args: {
  href: string;
  viewerDid?: string;
  followedDids: () => Promise<Set<string>>;
  signal?: AbortSignal;
}): Promise<AtmoRsvpEmbedMetadata | undefined> {
  const reference = atmoRsvpEventReference(args.href);
  // atmo.rsvp indexes the public network only; isolated local networks keep the plain link card.
  if (!reference || isIsolatedAtprotoNetwork()) return undefined;
  const did = await resolveActorDid(reference.actor, args.signal);
  const eventUri = `at://${did}/${EVENT}/${reference.rkey}`;
  const event = await atmo("rsvp.atmo.event.getRecord", { uri: eventUri }, args.signal) as AtmoRecord & { rsvpsCount?: unknown };
  const value = event.value;
  if (event.uri !== eventUri || typeof event.cid !== "string" || value?.$type !== EVENT || typeof value.name !== "string" || !value.name.trim()) {
    throw new Error("atmo.rsvp returned an invalid calendar event.");
  }
  const [responses, followed, viewer] = await Promise.all([
    attendees(eventUri, args.signal),
    args.viewerDid ? args.followedDids().catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
    args.viewerDid ? viewerResponse(args.viewerDid, eventUri, args.signal).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  const description = typeof value.description === "string" && value.description.trim() ? value.description.trim() : undefined;
  const startsAt = datetime(value.startsAt), endsAt = datetime(value.endsAt), place = location(value.locations);
  const eventMode = mode(value.mode), link = watchUrl(value.uris), accent = accentColor(value.theme);
  return {
    eventUri, eventCid: event.cid, name: value.name.trim(),
    ...(description ? { description } : {}),
    ...(startsAt ? { startsAt } : {}),
    ...(endsAt ? { endsAt } : {}),
    ...(place ? { location: place } : {}),
    ...(eventMode ? { mode: eventMode } : {}),
    ...(link ? { watchUrl: link } : {}),
    ...(accent ? { accentColor: accent } : {}),
    responseCount: typeof event.rsvpsCount === "number" ? event.rsvpsCount : responses.length,
    followedAttendees: responses.filter(row => followed.has(row.did)),
    ...(viewer ? { viewer } : {}),
  };
}

/** Writes, replaces, or clears the viewer's single RSVP for an event; returns the record key now holding it. */
export async function writeAtmoRsvp(session: OAuthSession, args: {
  eventUri: string; eventCid: string; status: AtmoRsvpStatus | undefined; existingRkey: string | undefined;
}): Promise<string | undefined> {
  const agent = createOAuthAgent(session);
  if (!args.status) {
    if (args.existingRkey) await agent.com.atproto.repo.deleteRecord({ repo: session.did, collection: RSVP, rkey: args.existingRkey });
    return undefined;
  }
  const record = {
    $type: RSVP,
    status: `${RSVP}#${args.status}`,
    subject: { uri: args.eventUri, cid: args.eventCid },
    createdAt: new Date().toISOString(),
  };
  if (args.existingRkey) {
    await agent.com.atproto.repo.putRecord({ repo: session.did, collection: RSVP, rkey: args.existingRkey, record });
    return args.existingRkey;
  }
  const { data } = await agent.com.atproto.repo.createRecord({ repo: session.did, collection: RSVP, record });
  const rkey = rkeyOf(data.uri);
  if (!rkey) throw new Error("The PDS returned an invalid RSVP record.");
  return rkey;
}
