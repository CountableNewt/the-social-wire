import { describe, expect, it } from "bun:test";
import { createReadLaterProvider } from "@/lib/readLaterProvider";

describe("createReadLaterProvider", () => {
  it("uses the latr-gateway provider id", () => {
    const provider = createReadLaterProvider(
      {
        getTokenInfo: async () => ({ sub: "did:plc:viewer", aud: "https://pds.example" }),
      } as never,
      {} as never,
      "did:plc:viewer"
    );
    expect(provider.id).toBe("latr-gateway");
  });
});
