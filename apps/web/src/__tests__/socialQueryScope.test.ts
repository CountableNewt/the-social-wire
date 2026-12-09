import { expect, it } from "bun:test";
import type { ModerationOpts } from "@atproto/api";
import { socialModerationScope } from "@/lib/socialQueryScope";

function moderation(labelers: string[], labelDefs: ModerationOpts["labelDefs"] = {}): ModerationOpts {
  return {
    userDid: "did:plc:viewer",
    prefs: { adultContentEnabled: false, labels: {}, labelers: labelers.map(did => ({ did, labels: {} })), mutedWords: [], hiddenPosts: [] },
    labelDefs,
  };
}

it("matches equivalent moderation regardless of labeler order", () => {
  expect(socialModerationScope(moderation(["did:plc:a", "did:plc:b"]))).toBe(socialModerationScope(moderation(["did:plc:b", "did:plc:a"])));
  expect(socialModerationScope(moderation(["did:plc:a"]))).not.toBe(socialModerationScope(moderation(["did:plc:b"])));
  expect(socialModerationScope(undefined)).toBe(socialModerationScope(undefined));
});

it("serializes large label definitions once per moderation object", () => {
  const labelDefs: NonNullable<ModerationOpts["labelDefs"]> = {};
  let reads = 0;
  Object.defineProperty(labelDefs, "did:plc:a", { enumerable: true, get: () => { reads++; return []; } });
  const options = moderation(["did:plc:a"], labelDefs);
  const scope = socialModerationScope(options);
  for (let i = 0; i < 20; i++) expect(socialModerationScope(options)).toBe(scope);
  expect(reads).toBe(1);
  expect(socialModerationScope(moderation(["did:plc:a"], { "did:plc:a": [] }))).toBe(scope);
});
