import type {
  ForgeCommitEmbed,
  ForgeDiffLine,
  ForgeEmbedMetadata,
  ForgePinnedRepo,
  ForgeReference,
  ForgeRepoEmbed,
  ForgeTicketEmbed,
  ForgeUserEmbed,
} from "./forgeEmbedTypes";
import {
  fetchBskyPublicProfile,
  fetchPdsRecord,
  fetchPublicJson,
  isDid,
  listPdsRecords,
  normalizeLanguageShares,
  resolveActorDid,
  resolveDidDocument,
  safeHttpsUrl,
  safeNumber,
  safeString,
  stripMarkdownExcerpt,
} from "./forgeAtprotoHelpers";

const KNOTLESS_ORIGIN = "https://knotless.dev";
const MAX_DIFF_PREVIEW_LINES = 6;

async function knotless(
  method: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = new URL(`/xrpc/${method}`, KNOTLESS_ORIGIN);
  url.search = new URLSearchParams(params).toString();
  return fetchPublicJson(url, signal);
}

function knotlessRepoUrl(actor: string, repo: string): string {
  return `${KNOTLESS_ORIGIN}/${encodeURIComponent(actor)}/${encodeURIComponent(repo)}`;
}

type KnotlessRepoResponse = {
  key?: unknown;
  private?: unknown;
  uri?: unknown;
  owner?: { did?: unknown; handle?: unknown; avatar?: unknown };
  name?: unknown;
  description?: unknown;
  defaultBranch?: unknown;
  openPulls?: unknown;
  openIssues?: unknown;
  starCount?: unknown;
  forkCount?: unknown;
};

async function fetchKnotlessRepo(
  ref: Extract<ForgeReference, { provider: "knotless"; kind: "repo" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeRepoEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const repoUri = `at://${ownerDid}/dev.knotless.repo/${ref.repo}`;
  const [repo, commitsRes, treeRes] = await Promise.all([
    knotless("dev.knotless.getRepo", { repo: repoUri }, signal) as Promise<KnotlessRepoResponse>,
    knotless("dev.knotless.listCommits", { repo: repoUri, limit: "1" }, signal).catch(
      () => undefined,
    ) as Promise<{ commits?: { sha?: unknown; message?: unknown; committedAt?: unknown }[] } | undefined>,
    knotless(
      "dev.knotless.getTree",
      { repo: repoUri, ...(ref.branch ? { ref: ref.branch } : {}) },
      signal,
    ).catch(() => undefined) as Promise<
      | {
          languages?: { name?: unknown; color?: unknown; bytes?: unknown; permille?: unknown }[];
        }
      | undefined
    >,
  ]);

  const name = safeString(repo.name);
  if (!name || (repo.private !== undefined && repo.private !== false)) throw new Error("Public Knotless repository not found.");
  const ownerHandle =
    safeString(repo.owner?.handle) ?? (!isDid(ref.actor) ? ref.actor : ownerDid);
  const topCommit = Array.isArray(commitsRes?.commits) ? commitsRes.commits[0] : undefined;
  const commitSha = safeString(topCommit?.sha);
  const commitFirstLine = safeString(topCommit?.message)?.split(/\r?\n/, 1)[0]?.trim();
  const languages = normalizeLanguageShares(
    Array.isArray(treeRes?.languages)
      ? treeRes.languages.map(lang => {
          const permille = safeNumber(lang?.permille);
          return {
            name: lang?.name,
            size: lang?.bytes,
            percentage: permille !== undefined ? permille / 10 : undefined,
            color: lang?.color,
          };
        })
      : [],
  );

  return {
    provider: "knotless",
    kind: "repo",
    href,
    repoUri: safeString(repo.uri) ?? repoUri,
    repoKey: safeString(repo.key),
    ownerHandle,
    ownerDid: safeString(repo.owner?.did) ?? ownerDid,
    ownerAvatarUrl: safeHttpsUrl(repo.owner?.avatar),
    name,
    description: safeString(repo.description),
    defaultBranch: ref.branch ?? safeString(repo.defaultBranch) ?? "main",
    topics: [],
    languages,
    stars: safeNumber(repo.starCount),
    forks: safeNumber(repo.forkCount),
    openIssues: safeNumber(repo.openIssues),
    openPulls: safeNumber(repo.openPulls),
    ...(commitSha && commitFirstLine
      ? {
          latestCommit: {
            sha: commitSha,
            message: commitFirstLine,
            committedAt: safeString(topCommit?.committedAt),
          },
        }
      : {}),
    cloneUrl: `knotless://${ownerHandle}/${name}`,
  };
}

async function fetchKnotlessCommit(
  ref: Extract<ForgeReference, { provider: "knotless"; kind: "commit" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeCommitEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const repoUri = `at://${ownerDid}/dev.knotless.repo/${ref.repo}`;
  const [commitRes, repoRes] = await Promise.all([
    knotless("dev.knotless.getCommit", { repo: repoUri, sha: ref.sha }, signal) as Promise<{
      commit?: {
        sha?: unknown;
        author?: { name?: unknown };
        committedAt?: unknown;
        date?: unknown;
        message?: unknown;
      };
      files?: {
        old?: unknown;
        new?: unknown;
        added?: unknown;
        removed?: unknown;
        rows?: { kind?: unknown; old?: unknown; new?: unknown; text?: unknown }[];
      }[];
    }>,
    knotless("dev.knotless.getRepo", { repo: repoUri }, signal).catch(() => undefined) as Promise<
      KnotlessRepoResponse | undefined
    >,
  ]);

  const rawMessage = safeString(commitRes.commit?.message);
  if (!rawMessage) throw new Error("Knotless commit not found.");
  const [firstLine, ...restLines] = rawMessage.split(/\r?\n/);
  const files = Array.isArray(commitRes.files) ? commitRes.files : [];
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += safeNumber(file.added) ?? 0;
    deletions += safeNumber(file.removed) ?? 0;
  }

  const firstFile = files[0];
  const diffFile = safeString(firstFile?.new) ?? safeString(firstFile?.old);
  const diffLines: ForgeDiffLine[] = [];
  if (Array.isArray(firstFile?.rows)) {
    for (const row of firstFile.rows) {
      if (diffLines.length >= MAX_DIFF_PREVIEW_LINES) break;
      const text = typeof row.text === "string" ? row.text : "";
      const rawKind = safeString(row.kind);
      if (rawKind === "h") continue;
      const kind: ForgeDiffLine["kind"] =
        rawKind === "+" ? "add" : rawKind === "-" ? "del" : "context";
      const ln = safeNumber(row.new) ?? safeNumber(row.old);
      diffLines.push({
        kind,
        ...(ln !== undefined ? { lineNumber: String(ln) } : {}),
        text: `${kind === "add" ? "+ " : kind === "del" ? "- " : "  "}${text}`,
      });
    }
  }

  const ownerHandle =
    safeString(repoRes?.owner?.handle) ?? (!isDid(ref.actor) ? ref.actor : ownerDid);
  const repoName = safeString(repoRes?.name) ?? ref.repo;

  return {
    provider: "knotless",
    kind: "commit",
    href,
    ownerHandle,
    repoName,
    repoUrl: knotlessRepoUrl(ownerHandle, repoName),
    sha: safeString(commitRes.commit?.sha) ?? ref.sha,
    branch: safeString(repoRes?.defaultBranch),
    title: firstLine.trim(),
    body: stripMarkdownExcerpt(restLines.join("\n"), 180),
    authorName: safeString(commitRes.commit?.author?.name),
    committedAt: safeString(commitRes.commit?.committedAt) ?? safeString(commitRes.commit?.date),
    additions,
    deletions,
    filesChanged: files.length,
    diffFile,
    diffLines,
  };
}

async function fetchKnotlessTicket(
  ref: Extract<ForgeReference, { provider: "knotless"; kind: "issue" | "pull" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeTicketEmbed> {
  const [ownerDid, authorDid] = await Promise.all([
    resolveActorDid(ref.actor, signal),
    resolveActorDid(ref.author, signal),
  ]);
  const repoUri = `at://${ownerDid}/dev.knotless.repo/${ref.repo}`;
  const collection = ref.kind === "pull" ? "dev.knotless.pull" : "dev.knotless.issue";

  const [authorDoc, repoRes, authorProfile] = await Promise.all([
    resolveDidDocument(authorDid, signal),
    knotless("dev.knotless.getRepo", { repo: repoUri }, signal).catch(() => undefined) as Promise<
      KnotlessRepoResponse | undefined
    >,
    fetchBskyPublicProfile(authorDid, signal),
  ]);
  if (!authorDoc.pdsUrl) throw new Error("Could not resolve author PDS for Knotless record.");

  const record = await fetchPdsRecord(authorDoc.pdsUrl, authorDid, collection, ref.rkey, signal);
  const val = record?.value;
  const title = safeString(val?.title);
  if (!title) throw new Error("Knotless record not found.");

  const ownerHandle =
    safeString(repoRes?.owner?.handle) ?? (!isDid(ref.actor) ? ref.actor : ownerDid);
  const repoName = safeString(repoRes?.name) ?? ref.repo;
  const head = val?.head as { branch?: unknown } | undefined;

  return {
    provider: "knotless",
    kind: ref.kind,
    href,
    uri: record?.uri ?? `at://${authorDid}/${collection}/${ref.rkey}`,
    ownerHandle,
    repoName,
    repoUrl: knotlessRepoUrl(ownerHandle, repoName),
    title,
    bodyExcerpt: stripMarkdownExcerpt(safeString(val?.body)),
    state: "open",
    authorDid,
    authorHandle: authorProfile?.handle ?? authorDoc.handle ?? (!isDid(ref.author) ? ref.author : undefined),
    createdAt: safeString(val?.createdAt),
    labels: [],
    targetBranch: safeString(val?.base),
    sourceBranch: safeString(head?.branch),
  };
}

async function fetchKnotlessUser(
  ref: Extract<ForgeReference, { provider: "knotless"; kind: "user" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeUserEmbed> {
  const did = await resolveActorDid(ref.actor, signal);
  const [profile, didDoc] = await Promise.all([
    knotless("dev.knotless.getProfile", { actor: did }, signal) as Promise<{
      did?: unknown;
      handle?: unknown;
      displayName?: unknown;
      description?: unknown;
      links?: { url?: unknown }[];
      avatar?: unknown;
      followersCount?: unknown;
      followsCount?: unknown;
    }>,
    resolveDidDocument(did, signal).catch(() => ({ pdsUrl: undefined, handle: undefined })),
  ]);

  const handle = safeString(profile.handle) ?? didDoc.handle ?? (!isDid(ref.actor) ? ref.actor : did);
  const repoRecords = didDoc.pdsUrl
    ? await listPdsRecords(didDoc.pdsUrl, did, "dev.knotless.repo", 20, signal).catch(() => [])
    : [];

  const pinnedRepos: ForgePinnedRepo[] = repoRecords.slice(0, 2).flatMap(rec => {
    const name = safeString(rec.value.name);
    if (!name) return [];
    return [
      {
        name,
        description: safeString(rec.value.description),
        url: knotlessRepoUrl(handle, name),
        defaultBranch: safeString(rec.value.defaultBranch),
      },
    ];
  });

  const website = Array.isArray(profile.links)
    ? profile.links.map(link => safeHttpsUrl(link?.url)).find(Boolean)
    : undefined;

  return {
    provider: "knotless",
    kind: "user",
    href,
    did: safeString(profile.did) ?? did,
    handle,
    displayName: safeString(profile.displayName),
    avatarUrl: safeHttpsUrl(profile.avatar),
    description: safeString(profile.description),
    website,
    repoCount: repoRecords.length,
    followersCount: safeNumber(profile.followersCount),
    followsCount: safeNumber(profile.followsCount),
    pinnedRepos,
  };
}

export async function fetchKnotlessEmbed(
  ref: Extract<ForgeReference, { provider: "knotless" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeEmbedMetadata> {
  switch (ref.kind) {
    case "repo":
      return fetchKnotlessRepo(ref, href, signal);
    case "commit":
      return fetchKnotlessCommit(ref, href, signal);
    case "issue":
    case "pull":
      return fetchKnotlessTicket(ref, href, signal);
    case "user":
      return fetchKnotlessUser(ref, href, signal);
  }
}
