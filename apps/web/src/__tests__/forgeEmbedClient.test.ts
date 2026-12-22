import { afterEach, expect, spyOn, test } from "bun:test";
import { fetchForgeEmbed, fetchTangledRepoLanguages, forgeEmbedReference } from "@/lib/forgeEmbed/forgeEmbedClient";

const OWNER_DID = "did:plc:qy5pluw2bsuq2x6albsgkvx3";
const REPO_DID = "did:plc:akmh2xiv3o33rhjl6v3iyn6n";
const KNOTLESS_DID = "did:plc:5svqtrhheairglgiiyvutzik";

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
});

const mockFetch = (
  fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch => Object.assign(fn, { preconnect: globalThis.fetch.preconnect });

test("parses Tangled repo, issue, pull, string, commit, pipeline, and profile links", () => {
  expect(forgeEmbedReference("https://tangled.org/samclemente.me/the-social-wire")).toEqual({
    provider: "tangled",
    kind: "repo",
    actor: "samclemente.me",
    repo: "the-social-wire",
  });
  expect(forgeEmbedReference("https://tangled.sh/@samclemente.me/the-social-wire/tree/dev/apps/web")).toEqual({
    provider: "tangled",
    kind: "repo",
    actor: "samclemente.me",
    repo: "the-social-wire",
    branch: "dev",
    path: "apps/web",
  });
  expect(forgeEmbedReference("https://tangled.org/samclemente.me/the-social-wire/issues/436")).toEqual({
    provider: "tangled",
    kind: "issue",
    actor: "samclemente.me",
    repo: "the-social-wire",
    id: "436",
  });
  expect(forgeEmbedReference("https://tangled.org/samclemente.me/the-social-wire/pulls/437")).toEqual({
    provider: "tangled",
    kind: "pull",
    actor: "samclemente.me",
    repo: "the-social-wire",
    id: "437",
  });
  expect(forgeEmbedReference("https://tangled.org/@samclemente.me/strings/3mxl6miagcv22")).toEqual({
    provider: "tangled",
    kind: "string",
    actor: "samclemente.me",
    rkey: "3mxl6miagcv22",
  });
  expect(forgeEmbedReference("https://tangled.org/strings/samclemente.me/3mxl6miagcv22")).toEqual({
    provider: "tangled",
    kind: "string",
    actor: "samclemente.me",
    rkey: "3mxl6miagcv22",
  });
  expect(forgeEmbedReference("https://tangled.org/samclemente.me/the-social-wire/commit/29460106792a7478")).toEqual({
    provider: "tangled",
    kind: "commit",
    actor: "samclemente.me",
    repo: "the-social-wire",
    sha: "29460106792a7478",
  });
  expect(forgeEmbedReference("https://tangled.org/samclemente.me/the-social-wire/pipelines/284")).toEqual({
    provider: "tangled",
    kind: "pipeline",
    actor: "samclemente.me",
    repo: "the-social-wire",
    id: "284",
  });
  expect(forgeEmbedReference("https://tangled.org/samclemente.me")).toEqual({
    provider: "tangled",
    kind: "user",
    actor: "samclemente.me",
  });
});

test("parses Knotless repo, pull, issue, commit, and profile links", () => {
  expect(forgeEmbedReference("https://knotless.dev/johnandersen777.bsky.social/webauthn-pds")).toEqual({
    provider: "knotless",
    kind: "repo",
    actor: "johnandersen777.bsky.social",
    repo: "webauthn-pds",
  });
  expect(
    forgeEmbedReference(
      `https://knotless.dev/johnandersen777.bsky.social/atlibs/pull/${KNOTLESS_DID}/3n44sv7nyggjk`,
    ),
  ).toEqual({
    provider: "knotless",
    kind: "pull",
    actor: "johnandersen777.bsky.social",
    repo: "atlibs",
    author: KNOTLESS_DID,
    rkey: "3n44sv7nyggjk",
  });
  expect(
    forgeEmbedReference(
      "https://knotless.dev/johnandersen777.bsky.social/webauthn-pds/commit/1327fe22dce8de8da09443e2d308e2a9cbd4c41a",
    ),
  ).toEqual({
    provider: "knotless",
    kind: "commit",
    actor: "johnandersen777.bsky.social",
    repo: "webauthn-pds",
    sha: "1327fe22dce8de8da09443e2d308e2a9cbd4c41a",
  });
  expect(forgeEmbedReference("https://knotless.dev/johnandersen777.bsky.social")).toEqual({
    provider: "knotless",
    kind: "user",
    actor: "johnandersen777.bsky.social",
  });
});

test("rejects non-forge, non-HTTPS, and reserved forge routes", () => {
  expect(forgeEmbedReference("http://tangled.org/samclemente.me/the-social-wire")).toBeUndefined();
  expect(forgeEmbedReference("https://tangled.org/explore")).toBeUndefined();
  expect(forgeEmbedReference("https://tangled.org/settings")).toBeUndefined();
  expect(forgeEmbedReference("https://knotless.dev/explore")).toBeUndefined();
  expect(forgeEmbedReference("https://github.com/samclemente/the-social-wire")).toBeUndefined();
});

test("fetches Tangled repo metadata without credentials via Bobbin XRPC", async () => {
  const repoUri = `at://${REPO_DID}/org.tangled.repo.manifest/self`;
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    mockFetch(async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === "https://api.tangled.org") {
        expect(init?.credentials).toBe("omit");
        expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      }
      if (url.pathname.endsWith("org.tangled.repo.listRepos")) {
        return Response.json({
          cursor: "more-repos",
          items: [
            {
              uri: repoUri,
              value: {
                declaration: { name: "the-social-wire", owner: OWNER_DID },
                description: "The Social Wire",
                topics: ["atprotocol", "bluesky"],
                spindle: "did:web:spindle.tangled.network",
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("org.tangled.repo.getRepo")) {
        return Response.json({
          uri: repoUri,
          defaultBranch: "main",
          knot: "knot1.tangled.sh",
          value: {
            declaration: { name: "the-social-wire", owner: OWNER_DID },
            description: "The Social Wire",
            topics: ["atprotocol", "bluesky"],
            spindle: "did:web:spindle.tangled.network",
          },
        });
      }
      if (url.pathname.endsWith("org.tangled.feed.listStars")) return Response.json({ total: 18, items: [] });
      if (url.pathname.endsWith("org.tangled.repo.listIssues")) return Response.json({ total: 14, items: [] });
      if (url.pathname.endsWith("org.tangled.repo.listPulls")) return Response.json({ total: 3, items: [] });
      if (url.hostname === "knot1.tangled.sh" && url.pathname.endsWith("org.tangled.git.listLanguages")) {
        expect(init?.credentials).toBe("omit");
        expect(url.searchParams.get("repo")).toBe(REPO_DID);
        expect(url.searchParams.get("ref")).toBe("main");
        return Response.json({
          ref: "main",
          totalSize: 1000,
          languages: [
            { name: "TypeScript", size: 591, percentage: 59 },
            { name: "Swift", size: 213, percentage: 21 },
            { name: "Go", size: 191, percentage: 19 },
            { name: "CSS", size: 5, percentage: 0 },
          ],
        });
      }
      if (url.pathname.endsWith("app.bsky.actor.getProfile")) {
        return Response.json({ did: OWNER_DID, handle: "samclemente.me", displayName: "Sam" });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  restores.push(() => fetchSpy.mockRestore());

  const embed = await fetchForgeEmbed({ href: `https://tangled.org/${OWNER_DID}/the-social-wire` });
  const paths = fetchSpy.mock.calls.map(([input]) => new URL(String(input)).pathname);
  expect(paths.filter(path => path.endsWith("org.tangled.repo.listRepos"))).toHaveLength(1);
  expect(paths.filter(path => path.endsWith("app.bsky.actor.getProfile"))).toHaveLength(1);
  expect(embed).toMatchObject({
    provider: "tangled",
    kind: "repo",
    ownerHandle: "samclemente.me",
    ownerDid: OWNER_DID,
    name: "the-social-wire",
    description: "The Social Wire",
    defaultBranch: "main",
    knot: "knot1.tangled.sh",
    spindle: "spindle.tangled.network",
    topics: ["atprotocol", "bluesky"],
    repoDid: REPO_DID,
    languages: [],
    stars: 18,
    openIssues: 14,
    openPulls: 3,
  });
  expect(paths.some(path => path.endsWith("org.tangled.git.listLanguages"))).toBe(false);

  if (embed?.kind !== "repo") throw new Error("Expected a repo embed.");
  expect(await fetchTangledRepoLanguages(embed)).toEqual([
    { name: "TypeScript", percentage: 59.1 },
    { name: "Swift", percentage: 21.3 },
    { name: "Go", percentage: 19.1 },
    { name: "CSS", percentage: 0.5 },
  ]);
});

test("fetches Tangled pull request ticket and patch rounds", async () => {
  const repoUri = `at://${REPO_DID}/org.tangled.repo.manifest/self`;
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    mockFetch(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("org.tangled.repo.listRepos")) {
        return Response.json({
          items: [{ uri: repoUri, value: { declaration: { name: "the-social-wire", owner: OWNER_DID } } }],
        });
      }
      if (url.pathname.endsWith("org.tangled.repo.getRepo")) {
        return Response.json({
          uri: repoUri,
          knot: "knot1.tangled.sh",
          value: { declaration: { name: "the-social-wire", owner: OWNER_DID } },
        });
      }
      if (url.pathname.endsWith("org.tangled.track.getTicket")) {
        return Response.json({
          uri: `at://${REPO_DID}/org.tangled.track.ticket/437`,
          author: OWNER_DID,
          commentCount: 4,
          state: "open",
          value: {
            title: { text: "feat(social): add Tangled embeds" },
            body: { text: "## Summary\nAdds **Folio** cards for Tangled." },
            targetBranch: "dev",
            createdAt: "2026-12-09T21:29:01Z",
          },
        });
      }
      if (url.hostname === "knot1.tangled.sh" && url.pathname.endsWith("com.atproto.repo.listRecords")) {
        return Response.json({
          records: [
            { uri: "at://r/p/1", value: { ticket: "437", source: { branch: "feat/social-rich-embeds" } } },
            { uri: "at://r/p/2", value: { ticket: "437", source: { branch: "feat/social-rich-embeds" } } },
          ],
        });
      }
      if (url.pathname.endsWith("app.bsky.actor.getProfile")) {
        return Response.json({ did: OWNER_DID, handle: "samclemente.me" });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  restores.push(() => fetchSpy.mockRestore());

  const embed = await fetchForgeEmbed({
    href: `https://tangled.org/${OWNER_DID}/the-social-wire/pulls/437`,
  });
  expect(embed).toMatchObject({
    provider: "tangled",
    kind: "pull",
    number: "437",
    title: "feat(social): add Tangled embeds",
    bodyExcerpt: "Summary Adds Folio cards for Tangled.",
    state: "open",
    targetBranch: "dev",
    sourceBranch: "feat/social-rich-embeds",
    roundCount: 2,
    commentCount: 4,
    authorHandle: "samclemente.me",
  });
});

test("fetches Tangled string with PDS fallback for sh.tangled.string", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    mockFetch(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("org.tangled.string.getString")) {
        return new Response("not found", { status: 404 });
      }
      if (url.hostname === "plc.directory") {
        return Response.json({
          alsoKnownAs: ["at://samclemente.me"],
          service: [{ id: "#atproto_pds", serviceEndpoint: "https://northsky.social" }],
        });
      }
      if (url.hostname === "northsky.social" && url.searchParams.get("collection") === "sh.tangled.string") {
        return Response.json({
          uri: `at://${OWNER_DID}/sh.tangled.string/3mxl6miagcv22`,
          value: {
            $type: "sh.tangled.string",
            filename: "resolver.ts",
            description: "Parse forge URLs",
            contents: "export const ok = true;\nconsole.log(ok);",
          },
        });
      }
      if (url.pathname.endsWith("app.bsky.actor.getProfile")) {
        return Response.json({ did: OWNER_DID, handle: "samclemente.me" });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  restores.push(() => fetchSpy.mockRestore());

  const embed = await fetchForgeEmbed({
    href: `https://tangled.org/${OWNER_DID}/strings/3mxl6miagcv22`,
  });
  expect(embed).toMatchObject({
    provider: "tangled",
    kind: "string",
    filename: "resolver.ts",
    language: "TypeScript",
    totalLines: 2,
    description: "Parse forge URLs",
    codePreview: ["export const ok = true;", "console.log(ok);"],
  });
});

test("fetches Knotless repo and commit metadata via knotless.dev XRPC", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    mockFetch(async (input, init) => {
      const url = new URL(String(input));
      expect(init?.credentials).toBe("omit");
      if (url.pathname.endsWith("dev.knotless.getRepo")) {
        return Response.json({
          uri: `at://${KNOTLESS_DID}/dev.knotless.repo/webauthn-pds`,
          key: "3n44sv7nyggjk",
          owner: { did: KNOTLESS_DID, handle: "johnandersen777.bsky.social" },
          name: "webauthn-pds",
          description: "Browser-hosted atproto PDS secured by WebAuthn passkeys",
          defaultBranch: "main",
          openPulls: 2,
          openIssues: 5,
          starCount: 12,
          forkCount: 3,
        });
      }
      if (url.pathname.endsWith("dev.knotless.listCommits")) {
        return Response.json({
          commits: [
            {
              sha: "1327fe22dce8de8da09443e2d308e2a9cbd4c41a",
              message: "feat: enforce per-write gating\n\nDetails here",
              committedAt: "2026-11-29T10:16:10-08:00",
            },
          ],
        });
      }
      if (url.pathname.endsWith("dev.knotless.getTree")) {
        return Response.json({
          ref: "main",
          languages: [
            { name: "TypeScript", color: "#3178c6", bytes: 985, permille: 985 },
            { name: "Other", color: "#ededed", bytes: 15, permille: 15 },
          ],
        });
      }
      if (url.pathname.endsWith("dev.knotless.getCommit")) {
        return Response.json({
          commit: {
            sha: "1327fe22dce8de8da09443e2d308e2a9cbd4c41a",
            author: { name: "John Andersen" },
            committedAt: "2026-11-29T10:16:10-08:00",
            message: "feat: enforce per-write gating\n\nExtra context",
          },
          files: [
            {
              old: "app/deno.json",
              new: "app/deno.json",
              added: 2,
              removed: 1,
              rows: [
                { kind: "-", old: 10, text: '"old": true' },
                { kind: "+", new: 10, text: '"new": true' },
              ],
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  restores.push(() => fetchSpy.mockRestore());

  const repo = await fetchForgeEmbed({ href: `https://knotless.dev/${KNOTLESS_DID}/webauthn-pds` });
  expect(repo).toMatchObject({
    provider: "knotless",
    kind: "repo",
    ownerHandle: "johnandersen777.bsky.social",
    repoKey: "3n44sv7nyggjk",
    name: "webauthn-pds",
    stars: 12,
    forks: 3,
    openIssues: 5,
    openPulls: 2,
    languages: [
      { name: "TypeScript", percentage: 98.5, color: "#3178c6" },
      { name: "Other", percentage: 1.5 },
    ],
    cloneUrl: "knotless://johnandersen777.bsky.social/webauthn-pds",
    latestCommit: {
      sha: "1327fe22dce8de8da09443e2d308e2a9cbd4c41a",
      message: "feat: enforce per-write gating",
    },
  });

  const commit = await fetchForgeEmbed({
    href: `https://knotless.dev/${KNOTLESS_DID}/webauthn-pds/commit/1327fe22dce8de8da09443e2d308e2a9cbd4c41a`,
  });
  expect(commit).toMatchObject({
    provider: "knotless",
    kind: "commit",
    title: "feat: enforce per-write gating",
    authorName: "John Andersen",
    additions: 2,
    deletions: 1,
    filesChanged: 1,
    diffFile: "app/deno.json",
  });
});

test("never exposes a public star target for a private Knotless repository", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(mockFetch(async () => Response.json({
    uri: `at://${KNOTLESS_DID}/dev.knotless.repo/hidden`, name: "hidden", key: "3n44sv7nyggjk", private: true,
  })));
  restores.push(() => fetchSpy.mockRestore());
  await expect(fetchForgeEmbed({ href: `https://knotless.dev/${KNOTLESS_DID}/hidden` })).rejects.toThrow("Public Knotless repository not found");
});
