import { afterEach, expect, spyOn, test } from "bun:test";
import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Atproto from "@/lib/atprotoClient";
import { atmoRsvpEventReference, fetchAtmoAttendees, fetchAtmoViewerResponse, fetchAtmoRsvpEmbed, writeAtmoRsvp } from "@/lib/atmoRsvpEmbedClient";

const host = "did:plc:host", viewer = "did:plc:viewer", friend = "did:plc:friend", stranger = "did:plc:stranger";
const EVENT = "community.lexicon.calendar.event", RSVP = "community.lexicon.calendar.rsvp";
const eventUri = `at://${host}/${EVENT}/3n4b7rcwkvsb4`, cid = "bafyreihozkq4sizlb36o5hley2b6sya6ns6dwzft3fwiu2r5utihxdvadq";
const restores: (() => void)[] = [];
afterEach(() => { while (restores.length) restores.pop()!(); });
const mockFetch = (fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>): typeof fetch => Object.assign(fn, { preconnect: globalThis.fetch.preconnect });
const rsvpRow = (did: string, status: string, rkey = "r1") => ({ uri: `at://${did}/${RSVP}/${rkey}`, cid, did, value: { $type: RSVP, status: `${RSVP}#${status}`, subject: { uri: eventUri, cid } } });

test("recognizes only atmo.rsvp event links", () => {
  expect(atmoRsvpEventReference("https://atmo.rsvp/p/iame.li/e/3n4b7rcwkvsb4")).toEqual({ actor: "iame.li", rkey: "3n4b7rcwkvsb4" });
  expect(atmoRsvpEventReference("https://atmo.rsvp/p/did%3Aplc%3Ahost/e/abc/")).toEqual({ actor: "did:plc:host", rkey: "abc" });
  expect(atmoRsvpEventReference("https://atmo.rsvp/p/iame.li")).toBeUndefined();
  expect(atmoRsvpEventReference("https://evil.example/p/iame.li/e/abc")).toBeUndefined();
  expect(atmoRsvpEventReference("http://atmo.rsvp/p/iame.li/e/abc")).toBeUndefined();
});

test("loads the event, followed responders and the viewer's RSVP without credentials", async () => {
  const requests: URL[] = [];
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(mockFetch(async (input, init) => {
    const url = new URL(String(input)); requests.push(url);
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    if (url.pathname.endsWith("rsvp.atmo.event.getRecord")) return Response.json({ uri: eventUri, cid, rsvpsCount: 3, value: { $type: EVENT, name: " Launch Party ", startsAt: "2026-12-12T20:00:00.000Z", locations: [{ name: "Online" }], mode: `${EVENT}#virtual`, theme: { accentColor: "pink" }, uris: [{ uri: "javascript:alert(1)" }, { uri: "https://stream.place/host.test", name: "Watch" }] } });
    const params = url.searchParams;
    if (params.get("actor") === viewer) return Response.json({ records: [rsvpRow(viewer, "interested", "mine")] });
    if (params.get("status") === `${RSVP}#going`) return Response.json({ records: [rsvpRow(friend, "going")], profiles: [{ did: friend, handle: "friend.test", value: { displayName: "Friend", avatar: { ref: { $link: "bafkreiavatar" } } } }] });
    return Response.json({ records: [rsvpRow(stranger, "interested"), rsvpRow(friend, "interested")], profiles: [] });
  }));
  restores.push(() => fetchSpy.mockRestore());
  const event = await fetchAtmoRsvpEmbed({ href: `https://atmo.rsvp/p/${encodeURIComponent(host)}/e/3n4b7rcwkvsb4` });
  expect(event).toEqual({
    eventUri, eventCid: cid, name: "Launch Party", startsAt: "2026-12-12T20:00:00.000Z", location: "Online", mode: "virtual", watchUrl: "https://stream.place/host.test", accentColor: "pink", responseCount: 3,
    followedAttendees: [],
  });
  expect(requests).toHaveLength(1);
  expect(await fetchAtmoViewerResponse(viewer, eventUri)).toEqual({status: "interested", rkey: "mine"});
  expect(await fetchAtmoAttendees(eventUri)).toEqual([
    { did: friend, status: "going", displayName: "Friend", avatarUrl: `https://cdn.bsky.app/img/avatar_thumbnail/plain/${friend}/bafkreiavatar@jpeg` },
    { did: stranger, status: "interested" },
  ]);
  expect(requests.every(url => url.origin === "https://atmo.rsvp")).toBe(true);
});

test("rejects an event the index did not resolve to the linked record", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(mockFetch(async () => Response.json({ uri: `at://${host}/${EVENT}/other`, cid, value: { $type: EVENT, name: "x" } })));
  restores.push(() => fetchSpy.mockRestore());
  await expect(fetchAtmoRsvpEmbed({ href: `https://atmo.rsvp/p/${host}/e/3n4b7rcwkvsb4` })).rejects.toThrow("invalid calendar event");
});

test("RSVP writes create, replace in place, and delete a single record", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const repo = {
    createRecord: async (args: Record<string, unknown>) => { calls.push(["create", args]); return { data: { uri: `at://${viewer}/${RSVP}/new`, cid } }; },
    putRecord: async (args: Record<string, unknown>) => { calls.push(["put", args]); return { data: {} }; },
    deleteRecord: async (args: Record<string, unknown>) => { calls.push(["delete", args]); return { data: {} }; },
  };
  const spy = spyOn(Atproto, "createOAuthAgent").mockReturnValue({ com: { atproto: { repo } } } as unknown as Agent);
  restores.push(() => spy.mockRestore());
  const session = { did: viewer } as unknown as OAuthSession;
  expect(await writeAtmoRsvp(session, { eventUri, eventCid: cid, status: "going", existingRkey: undefined })).toBe("new");
  expect(await writeAtmoRsvp(session, { eventUri, eventCid: cid, status: "interested", existingRkey: "new" })).toBe("new");
  expect(await writeAtmoRsvp(session, { eventUri, eventCid: cid, status: undefined, existingRkey: "new" })).toBeUndefined();
  expect(calls.map(([kind]) => kind)).toEqual(["create", "put", "delete"]);
  expect(calls[0][1]).toMatchObject({ repo: viewer, collection: RSVP, record: { $type: RSVP, status: `${RSVP}#going`, subject: { uri: eventUri, cid } } });
  expect(calls[1][1]).toMatchObject({ rkey: "new", record: { status: `${RSVP}#interested` } });
  expect(calls[2][1]).toEqual({ repo: viewer, collection: RSVP, rkey: "new" });
});
