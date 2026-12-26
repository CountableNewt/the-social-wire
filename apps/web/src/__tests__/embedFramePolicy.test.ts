import { describe, it, expect } from "bun:test";
import { isBlockedEmbedProbeHostname } from "@/lib/embedFramePolicy";

describe("isBlockedEmbedProbeHostname", () => {
  it("blocks loopback and RFC1918-style hosts", () => {
    expect(isBlockedEmbedProbeHostname("localhost")).toBe(true);
    expect(isBlockedEmbedProbeHostname("127.0.0.1")).toBe(true);
    expect(isBlockedEmbedProbeHostname("192.168.1.1")).toBe(true);
    expect(isBlockedEmbedProbeHostname("10.0.0.1")).toBe(true);
    expect(isBlockedEmbedProbeHostname("172.20.0.1")).toBe(true);
  });

  it("allows public hosts", () => {
    expect(isBlockedEmbedProbeHostname("changelog.offprint.app")).toBe(false);
    expect(isBlockedEmbedProbeHostname("example.com")).toBe(false);
  });
});
