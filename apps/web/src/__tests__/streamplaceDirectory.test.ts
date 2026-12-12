import { describe, expect, it } from "bun:test";
import { parseStreamplaceDirectory } from "@/lib/livestream/streamplaceDirectory";
import { streamplaceChannelFromUrl } from "@/lib/streamplaceChannel";

const did = "did:plc:3rwz3xfw2crswgifqgc3g7zh";
describe("Streamplace channel recognition", () => {
  it("accepts canonical handles and DID links", () => {
    expect(streamplaceChannelFromUrl("https://stream.place/XAN.lol/?ref=social#live")).toBe("xan.lol");
    expect(streamplaceChannelFromUrl(`https://stream.place/${encodeURIComponent(did)}`)).toBe(did);
  });

  it("keeps other paths and untrusted origins out of the player", () => {
    for (const value of [
      "https://stream.place/", "https://stream.place/settings", "https://stream.place/xan.lol/recordings",
      "https://stream.place.evil.example/xan.lol", "https://stream.place:8443/xan.lol",
      "https://user@stream.place/xan.lol", "http://stream.place/xan.lol", "https://stream.place/%2fxan.lol", "broken",
    ]) expect(streamplaceChannelFromUrl(value)).toBeUndefined();
  });
});

describe("Streamplace live directory", () => {
  const entry = {
    author: { did, handle: "xan.lol", displayName: "Xan", avatar: "https://cdn.example/avatar.jpg" },
    viewerCount: { count: 0 },
    record: { title: "Sunset Build", activity: { name: "Minecraft" }, tags: ["casual", "casual", 3], createdAt: "2026-12-10T02:15:00Z" },
  };
  it("reads provider metadata, including a legitimate zero viewer count", () => {
    expect(parseStreamplaceDirectory({ streams: [entry, entry, null, { ...entry, record: { endedAt: "today" } }] })).toEqual([{
      did, handle: "xan.lol", displayName: "Xan", avatar: "https://cdn.example/avatar.jpg", viewers: 0,
      title: "Sunset Build", activity: "Minecraft", tags: ["casual"], startedAt: "2026-12-10T02:15:00Z",
      poster: `https://stream.place/api/playback/${encodeURIComponent(did)}/stream.jpg`,
    }]);
    expect(parseStreamplaceDirectory({ streams: [{ ...entry, record: { endedAt: "today" } }] })).toEqual([]);
  });
  it("displays a label-based activity when the stream has no named game", () => {
    const [channel] = parseStreamplaceDirectory({ streams: [{ ...entry, record: { ...entry.record, activity: { label: "just_chatting" } } }] });
    expect(channel.activity).toBe("just chatting");
  });
  it("retains anonymous-handle channels by DID and rejects malformed directory responses", () => {
    const [channel] = parseStreamplaceDirectory({ streams: [{ ...entry, author: { did, handle: "handle.invalid", avatar: "javascript:void(0)" } }] });
    expect(channel.handle).toBe(did);
    expect(channel.avatar).toBeUndefined();
    expect(() => parseStreamplaceDirectory({})).toThrow();
    expect(parseStreamplaceDirectory({ streams: [] })).toEqual([]);
  });
});
