import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import { SocialAtmoRsvpEmbedPreview } from "@/elyx/previews/SocialAtmoRsvpEmbedPreview";
import { publication } from "@/elyx/publication.adapter";
import { verification } from "@/elyx/verification.adapter";

afterEach(() => {
  cleanup();
});

describe("Elyx preview fixtures and adapters", () => {
  it("renders the RSVP ticket preview in upcoming, live, and ended states", () => {
    const { rerender } = render(<SocialAtmoRsvpEmbedPreview scenario="upcoming" />);
    expect(screen.getByText("Open Social Night: Building for the Open Web")).toBeTruthy();

    rerender(<SocialAtmoRsvpEmbedPreview scenario="live" signedOut />);
    expect(screen.getByText("Watch Live")).toBeTruthy();

    rerender(<SocialAtmoRsvpEmbedPreview scenario="ended" response="none" />);
    expect(screen.queryByRole("group", { name: "RSVP" })).toBeNull();
  });

  it("returns default publication and verification adapter fixtures", () => {
    expect(publication()).toEqual({ name: "The Sunday Edition" });
    expect(publication({ name: "Daily Wire" })).toEqual({ name: "Daily Wire" });
    expect(verification().verification).toBeUndefined();
    expect(verification({ scenario: "verified" }).verification?.verifiedStatus).toBe("valid");
    expect(
      verification({ scenario: "trusted-verifier" }).verification?.trustedVerifierStatus,
    ).toBe("valid");
  });
});
