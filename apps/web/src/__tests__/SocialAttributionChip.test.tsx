import { afterEach, describe, expect, it } from "bun:test";
import type { ModerationOpts } from "@atproto/api";
import { cleanup, render } from "@testing-library/react";
import { SocialAttributionChip } from "@/components/Social/SocialAttributionChip";

const moderation: ModerationOpts = {
  userDid: "did:plc:viewer",
  prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] },
};

afterEach(cleanup);

describe("SocialAttributionChip", () => {
  for (const [reason, color, hue] of [["reply", "blue", 260], ["quote", "violet", 293], ["repost", "green", 150]] as const) {
    it(`shows a single inherited verification badge for a ${reason} with multiple issuers`, () => {
      const author = {
        did: "did:web:person.test", handle: "person.test", pronouns: "she/her",
        verification: {
          verifiedStatus: "valid", trustedVerifierStatus: "none",
          verifications: ["did:web:first.test", "did:web:second.test"].map(issuer => ({
            issuer, uri: `at://${issuer}/app.bsky.graph.verification/one`, isValid: true, createdAt: "2026-11-07T00:00:00Z",
          })),
        },
      };
      const { getByRole } = render(<SocialAttributionChip reason={reason} label={reason} author={author} moderation={moderation} />);
      const badge = getByRole("img", { name: "Verified on Bluesky" });
      expect(badge.style.color).toBe("inherit");
      if (reason === "repost") {
        const link = badge.closest("a")!;
        expect(link.textContent).toContain("she/her");
        expect(Array.from(link.classList)).toEqual(expect.arrayContaining(["items-center", "gap-1.5"]));
      }
      expect(badge.querySelectorAll("svg")).toHaveLength(1);
    });

    it(`uses ${color} for the ${reason} chip and glyph in both themes`, () => {
      const { container } = render(<SocialAttributionChip reason={reason} label={reason} moderation={moderation} />);
      const chip = container.firstElementChild!;
      expect(Array.from(chip.classList)).toEqual(expect.arrayContaining([
        "social-attribution-chip", `[--action-hue:${hue}]`,
      ]));
      expect(chip.classList.contains("[--action-dark-fill:0.31_0.105]")).toBe(reason !== "repost");
      const glyph = chip.querySelector("svg")!;
      expect(glyph.classList.contains("text-inherit")).toBe(true);
      expect(glyph.classList.contains(`dark:text-${color}-400`)).toBe(false);
    });
  }
});
