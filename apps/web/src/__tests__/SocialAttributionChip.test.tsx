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
  for (const [reason, color] of [["reply", "blue"], ["quote", "violet"], ["repost", "green"]] as const) {
    it(`uses ${color} for the ${reason} chip and glyph in both themes`, () => {
      const { container } = render(<SocialAttributionChip reason={reason} label={reason} moderation={moderation} />);
      const chip = container.firstElementChild!;
      expect(Array.from(chip.classList)).toEqual(expect.arrayContaining([
        `border-${color}-200`, `bg-${color}-50`, `text-${color}-800`,
        `dark:border-${color}-800`, `dark:bg-${color}-950`, `dark:text-${color}-200`,
      ]));
      const glyph = chip.querySelector("svg")!;
      expect(glyph.classList.contains("text-inherit")).toBe(true);
      expect(glyph.classList.contains(`dark:text-${color}-400`)).toBe(false);
    });
  }
});
