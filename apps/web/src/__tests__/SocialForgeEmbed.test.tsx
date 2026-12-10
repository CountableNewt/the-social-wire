import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { summarizeLanguageSegments } from "@/components/Social/ForgeEmbed/ForgeLanguageBar";
import { ForgeEmbedCard } from "@/components/Social/ForgeEmbed/SocialForgeEmbed";
import type { ForgeEmbedMetadata } from "@/lib/forgeEmbed/forgeEmbedTypes";

const SAMPLES: { label: string; data: ForgeEmbedMetadata; expectedText: string[] }[] = [
  {
    label: "Tangled repo",
    data: {
      provider: "tangled",
      kind: "repo",
      href: "https://tangled.org/samclemente.me/the-social-wire",
      ownerHandle: "samclemente.me",
      ownerDid: "did:plc:owner",
      name: "the-social-wire",
      description: "ATProto reader and social client",
      defaultBranch: "main",
      knot: "knot1.tangled.sh",
      topics: ["atprotocol", "bluesky"],
      languages: [
        { name: "TypeScript", percentage: 59.11 },
        { name: "Swift", percentage: 21.26 },
        { name: "Go", percentage: 19.1 },
        { name: "CSS", percentage: 0.2 },
        { name: "Python", percentage: 0.19 },
        { name: "Shell", percentage: 0.11 },
        { name: "HTML", percentage: 0.02 },
        { name: "Docker", percentage: 0.01 },
      ],
      stars: 184,
      openIssues: 14,
      openPulls: 3,
      cloneUrl: "https://tangled.org/samclemente.me/the-social-wire.git",
    },
    expectedText: [
      "Tangled Repository",
      "the-social-wire",
      "knot1.tangled.sh",
      "184",
      "Language breakdown",
      "TypeScript",
      "59.1%",
      "Swift",
      "21.3%",
      "Go",
      "19.1%",
      "Other",
      "0.5%",
      "Open Repository",
    ],
  },
  {
    label: "Knotless repo",
    data: {
      provider: "knotless",
      kind: "repo",
      href: "https://knotless.dev/johnandersen777.bsky.social/webauthn-pds",
      ownerHandle: "johnandersen777.bsky.social",
      ownerDid: "did:plc:john",
      name: "webauthn-pds",
      description: "Browser-hosted atproto PDS",
      defaultBranch: "main",
      topics: [],
      languages: [],
      stars: 9,
      forks: 2,
      latestCommit: { sha: "1327fe22dce8", message: "feat: enforce per-write gating" },
      cloneUrl: "knotless://johnandersen777.bsky.social/webauthn-pds",
    },
    expectedText: ["Knotless Repository", "webauthn-pds", "1327fe2", "feat: enforce per-write gating"],
  },
  {
    label: "Tangled pull request",
    data: {
      provider: "tangled",
      kind: "pull",
      href: "https://tangled.org/samclemente.me/the-social-wire/pulls/437",
      ownerHandle: "samclemente.me",
      repoName: "the-social-wire",
      repoUrl: "https://tangled.org/samclemente.me/the-social-wire",
      number: "437",
      title: "feat(social): add Tangled embeds",
      bodyExcerpt: "Renders Folio cards for Tangled and Knotless links.",
      state: "open",
      authorHandle: "samclemente.me",
      commentCount: 5,
      labels: ["web"],
      targetBranch: "dev",
      sourceBranch: "feat/social-rich-embeds",
      roundCount: 2,
    },
    expectedText: ["Pull Request", "#437", "dev ← feat/social-rich-embeds", "2 rounds", "Review Pull Request"],
  },
  {
    label: "Tangled string",
    data: {
      provider: "tangled",
      kind: "string",
      href: "https://tangled.org/samclemente.me/strings/3mxl6miagcv22",
      uri: "at://did:plc:owner/sh.tangled.string/3mxl6miagcv22",
      authorHandle: "samclemente.me",
      authorDid: "did:plc:owner",
      filename: "resolve.ts",
      description: "Parse forge URLs",
      language: "TypeScript",
      codePreview: ["export const ok = true;"],
      totalLines: 1,
      byteSize: 23,
      rawCode: "export const ok = true;",
    },
    expectedText: ["resolve.ts", "Tangled String by @samclemente.me", "TypeScript", "Copy Code", "Open String"],
  },
  {
    label: "Knotless user profile",
    data: {
      provider: "knotless",
      kind: "user",
      href: "https://knotless.dev/johnandersen777.bsky.social",
      did: "did:plc:john",
      handle: "johnandersen777.bsky.social",
      displayName: "John",
      description: "Building PDS-native tools",
      repoCount: 6,
      followersCount: 12,
      pinnedRepos: [
        { name: "webauthn-pds", description: "Browser PDS", url: "https://knotless.dev/johnandersen777.bsky.social/webauthn-pds" },
      ],
    },
    expectedText: ["Knotless Profile", "John", "@johnandersen777.bsky.social", "webauthn-pds", "View Profile"],
  },
  {
    label: "Knotless commit with diff",
    data: {
      provider: "knotless",
      kind: "commit",
      href: "https://knotless.dev/johnandersen777.bsky.social/webauthn-pds/commit/1327fe22dce8",
      ownerHandle: "johnandersen777.bsky.social",
      repoName: "webauthn-pds",
      repoUrl: "https://knotless.dev/johnandersen777.bsky.social/webauthn-pds",
      sha: "1327fe22dce8",
      branch: "main",
      title: "feat: enforce per-write gating",
      authorName: "John Andersen",
      additions: 3,
      deletions: 1,
      filesChanged: 1,
      diffFile: "app/deno.json",
      diffLines: [{ kind: "add", lineNumber: "13", text: '+ "ok": true' }],
    },
    expectedText: ["Commit 1327fe2", "app/deno.json", "+3", "View Commit"],
  },
  {
    label: "Tangled Spindle CI pipeline",
    data: {
      provider: "tangled",
      kind: "pipeline",
      href: "https://tangled.org/samclemente.me/the-social-wire/pipelines/284",
      ownerHandle: "samclemente.me",
      repoName: "the-social-wire",
      repoUrl: "https://tangled.org/samclemente.me/the-social-wire",
      pipelineId: "284",
      spindle: "spindle.tangled.network",
      branch: "main",
      title: "Spindle CI · the-social-wire",
    },
    expectedText: ["Spindle CI", "Run 284", "spindle.tangled.network", "View Pipeline"],
  },
];

for (const sample of SAMPLES) {
  test(`renders Direction A Folio card for ${sample.label}`, () => {
    const html = renderToStaticMarkup(<ForgeEmbedCard data={sample.data} />);
    expect(html).toContain("forge-folio");
    expect(html).toContain("forge-sheet");
    expect(html).toContain("forge-dock");
    for (const token of sample.expectedText) {
      expect(html).toContain(token);
    }
  });
}

test("omits language breakdown graph when repo has no language data", () => {
  const html = renderToStaticMarkup(<ForgeEmbedCard data={SAMPLES[1].data} />);
  expect(html).not.toContain("Language breakdown");
});

test("rolls tiny tail languages into Other while keeping small full breakdowns intact", () => {
  const rolled = summarizeLanguageSegments([
    { name: "TypeScript", percentage: 59.11 },
    { name: "Swift", percentage: 21.26 },
    { name: "Go", percentage: 19.1 },
    { name: "CSS", percentage: 0.2 },
    { name: "Python", percentage: 0.19 },
    { name: "Shell", percentage: 0.11 },
  ]);
  expect(rolled.map(item => [item.name, item.label])).toEqual([
    ["TypeScript", "59.1%"],
    ["Swift", "21.3%"],
    ["Go", "19.1%"],
    ["Other", "0.5%"],
  ]);

  const compact = summarizeLanguageSegments([
    { name: "TypeScript", percentage: 85 },
    { name: "CSS", percentage: 12 },
    { name: "HTML", percentage: 2.5 },
    { name: "Shell", percentage: 0.5 },
  ]);
  expect(compact.map(item => [item.name, item.label])).toEqual([
    ["TypeScript", "85%"],
    ["CSS", "12%"],
    ["HTML", "2.5%"],
    ["Shell", "0.5%"],
  ]);
});
