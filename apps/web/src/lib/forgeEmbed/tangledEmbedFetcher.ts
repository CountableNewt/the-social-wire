import type {
  ForgeCommitEmbed,
  ForgeEmbedMetadata,
  ForgeLanguageShare,
  ForgePinnedRepo,
  ForgePipelineEmbed,
  ForgeReference,
  ForgeRepoEmbed,
  ForgeStringEmbed,
  ForgeTicketEmbed,
  ForgeUserEmbed,
} from "./forgeEmbedTypes";
import {
  avatarFromBlob,
  fetchBskyPublicProfile,
  fetchPdsRecord,
  fetchPublicJson,
  inferLanguageFromFilename,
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

const TANGLED_API_ORIGIN = "https://api.tangled.org";
const TANGLED_WEB_ORIGIN = "https://tangled.org";
const MAX_REPO_PAGES = 3;
const MAX_PREVIEW_LINES = 8;
const LANGUAGES_TIMEOUT_MS = 15_000;

type TangledRepoItem = {
  uri?: unknown;
  cid?: unknown;
  defaultBranch?: unknown;
  knot?: unknown;
  value?: {
    declaration?: { name?: unknown; owner?: unknown };
    description?: unknown;
    topics?: unknown;
    website?: unknown;
    spindle?: unknown;
    createdAt?: unknown;
  };
};

type TangledHint = { title?: string; description?: string };

async function bobbin(
  method: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = new URL(`/xrpc/${method}`, TANGLED_API_ORIGIN);
  url.search = new URLSearchParams(params).toString();
  return fetchPublicJson(url, signal);
}

function repoDidFromManifestUri(uri: string): string | undefined {
  const match = /^at:\/\/(did:[^/]+)\//.exec(uri);
  return match?.[1];
}

async function listActorRepos(ownerDid: string, signal?: AbortSignal, targetName?: string): Promise<TangledRepoItem[]> {
  const collected: TangledRepoItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_REPO_PAGES; page++) {
    const params: Record<string, string> = { subject: ownerDid, limit: "50" };
    if (cursor) params.cursor = cursor;
    const response = (await bobbin("org.tangled.repo.listRepos", params, signal)) as {
      items?: unknown;
      cursor?: unknown;
    };
    const items = Array.isArray(response.items) ? (response.items as TangledRepoItem[]) : [];
    collected.push(...items);
    if (targetName && items.some(item => safeString(item.value?.declaration?.name)?.toLowerCase() === targetName)) break;
    const nextCursor = safeString(response.cursor);
    if (!nextCursor || nextCursor === cursor || items.length === 0) break;
    cursor = nextCursor;
  }
  return collected;
}

async function findTangledRepo(
  ownerDid: string,
  repoName: string,
  signal?: AbortSignal,
): Promise<{ repoDid: string; repoUri: string; match: TangledRepoItem }> {
  const target = repoName.toLowerCase();
  const items = await listActorRepos(ownerDid, signal, target);
  const match = items.find(
    item => safeString(item.value?.declaration?.name)?.toLowerCase() === target,
  );
  const repoUri = safeString(match?.uri);
  const repoDid = repoUri ? repoDidFromManifestUri(repoUri) : undefined;
  if (!match || !repoUri || !repoDid) {
    throw new Error("Tangled repository not found.");
  }
  return { repoDid, repoUri, match };
}

async function fetchTangledRepoDetail(
  repoUri: string,
  match: TangledRepoItem,
  signal?: AbortSignal,
): Promise<TangledRepoItem> {
  const detail = (await bobbin("org.tangled.repo.getRepo", { repo: repoUri }, signal).catch(
    () => match,
  )) as TangledRepoItem;
  return detail ?? match;
}

async function resolveTangledRepoRecord(
  ownerDid: string,
  repoName: string,
  signal?: AbortSignal,
): Promise<{ repoDid: string; repoUri: string; detail: TangledRepoItem }> {
  const { repoDid, repoUri, match } = await findTangledRepo(ownerDid, repoName, signal);
  return { repoDid, repoUri, detail: await fetchTangledRepoDetail(repoUri, match, signal) };
}

async function fetchRepoTotalCount(
  method: "org.tangled.repo.listIssues" | "org.tangled.repo.listPulls" | "org.tangled.feed.listStars",
  repoDid: string,
  signal?: AbortSignal,
): Promise<number | undefined> {
  try {
    const res = (await bobbin(method, { subject: repoDid, limit: "1" }, signal)) as {
      total?: unknown;
      items?: unknown;
    };
    const total = safeNumber(res.total);
    if (total !== undefined) return total;
    return Array.isArray(res.items) ? res.items.length : undefined;
  } catch {
    return undefined;
  }
}

function normalizeSpindleLabel(raw: unknown): string | undefined {
  const value = safeString(raw);
  if (!value) return undefined;
  return value.startsWith("did:web:") ? value.slice("did:web:".length) : value;
}

function normalizeTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(topic => safeString(topic))
    .filter((topic): topic is string => Boolean(topic))
    .slice(0, 6);
}

function normalizeState(raw: unknown): "open" | "closed" | "merged" {
  const state = safeString(raw)?.toLowerCase();
  if (state === "merged") return "merged";
  if (state === "closed") return "closed";
  return "open";
}

function tangledRepoUrl(actor: string, repo: string): string {
  return `${TANGLED_WEB_ORIGIN}/${encodeURIComponent(actor)}/${encodeURIComponent(repo)}`;
}

async function resolveHandleLabel(actor: string, did: string, signal?: AbortSignal): Promise<string> {
  if (!isDid(actor)) return actor;
  const profile = await fetchBskyPublicProfile(did, signal);
  return profile?.handle ?? actor;
}

/** Knots can take a minute to answer this, so it loads after the card and gives up early. */
export async function fetchTangledRepoLanguages(
  repo: Pick<ForgeRepoEmbed, "knot" | "repoDid" | "defaultBranch">,
  signal?: AbortSignal,
): Promise<ForgeLanguageShare[]> {
  const { knot: knotHost, repoDid, defaultBranch: branch } = repo;
  if (!knotHost || !repoDid) return [];
  const rawBase = knotHost.includes("://") ? knotHost : `https://${knotHost}`;
  const base = safeHttpsUrl(rawBase);
  if (!base) return [];
  try {
    const url = new URL("/xrpc/org.tangled.git.listLanguages", base);
    const params: Record<string, string> = { repo: repoDid };
    if (branch) params.ref = branch;
    url.search = new URLSearchParams(params).toString();
    const timeout = AbortSignal.timeout(LANGUAGES_TIMEOUT_MS);
    const res = (await fetchPublicJson(
      url,
      signal ? AbortSignal.any([signal, timeout]) : timeout,
    )) as {
      languages?: unknown;
      totalSize?: unknown;
    };
    return normalizeLanguageShares(res?.languages, res?.totalSize);
  } catch {
    return [];
  }
}

async function fetchTangledRepo(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "repo" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeRepoEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const ownerProfilePromise = fetchBskyPublicProfile(ownerDid, signal);
  const { repoDid, repoUri, match } = await findTangledRepo(ownerDid, ref.repo, signal);
  const [ownerProfile, detail, stars, openIssues, openPulls] = await Promise.all([
    ownerProfilePromise,
    fetchTangledRepoDetail(repoUri, match, signal),
    fetchRepoTotalCount("org.tangled.feed.listStars", repoDid, signal),
    fetchRepoTotalCount("org.tangled.repo.listIssues", repoDid, signal),
    fetchRepoTotalCount("org.tangled.repo.listPulls", repoDid, signal),
  ]);
  const ownerHandle = isDid(ref.actor) ? ownerProfile?.handle ?? ref.actor : ref.actor;
  const knotHost = safeString(detail.knot);
  const branchRef = ref.branch ?? safeString(detail.defaultBranch);
  const value = detail.value ?? {};
  const name = safeString(value.declaration?.name) ?? ref.repo;
  return {
    provider: "tangled",
    kind: "repo",
    href,
    repoUri,
    repoDid,
    ownerHandle,
    ownerDid,
    ownerAvatarUrl: ownerProfile?.avatar,
    name,
    description: safeString(value.description),
    defaultBranch: branchRef ?? "main",
    knot: knotHost,
    spindle: normalizeSpindleLabel(value.spindle),
    website: safeHttpsUrl(value.website),
    topics: normalizeTopics(value.topics),
    languages: [],
    stars,
    openIssues,
    openPulls,
    cloneUrl: `https://tangled.org/${ownerHandle}/${name}.git`,
  };
}

async function fetchTangledTicket(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "issue" | "pull" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeTicketEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const [{ repoDid, detail }, ownerHandle] = await Promise.all([
    resolveTangledRepoRecord(ownerDid, ref.repo, signal),
    resolveHandleLabel(ref.actor, ownerDid, signal),
  ]);
  const ticketUri = `at://${repoDid}/org.tangled.track.ticket/${ref.id}`;
  const ticket = (await bobbin("org.tangled.track.getTicket", { uri: ticketUri }, signal)) as {
    uri?: unknown;
    author?: unknown;
    commentCount?: unknown;
    state?: unknown;
    value?: {
      title?: { text?: unknown } | string;
      body?: { text?: unknown } | string;
      state?: unknown;
      targetBranch?: unknown;
      createdAt?: unknown;
      "x-tngl-editor"?: unknown;
      labels?: unknown;
    };
  };
  const val = ticket.value;
  const rawTitle = typeof val?.title === "string" ? val.title : safeString(val?.title?.text);
  if (!rawTitle) throw new Error("Tangled ticket is missing a title.");
  const rawBody = typeof val?.body === "string" ? val.body : safeString(val?.body?.text);
  const authorDid = safeString(ticket.author) ?? safeString(val?.["x-tngl-editor"]);
  const knotHost = safeString(detail.knot);

  const [authorProfile, patches] = await Promise.all([
    authorDid ? fetchBskyPublicProfile(authorDid, signal) : Promise.resolve(undefined),
    ref.kind === "pull" && knotHost
      ? listPdsRecords(`https://${knotHost}`, repoDid, "org.tangled.review.patch", 50, signal).catch(
          () => [],
        )
      : Promise.resolve([]),
  ]);

  const matchingPatches = patches.filter(patch => safeString(patch.value.ticket) === ref.id);
  const latestPatch = matchingPatches[0];
  const sourceBranch = safeString(
    (latestPatch?.value.source as { branch?: unknown } | undefined)?.branch,
  );
  const repoName = safeString(detail.value?.declaration?.name) ?? ref.repo;
  const targetBranch = safeString(val?.targetBranch);
  const kind: "issue" | "pull" = targetBranch ? "pull" : ref.kind;

  return {
    provider: "tangled",
    kind,
    href,
    uri: safeString(ticket.uri) ?? ticketUri,
    ownerHandle,
    repoName,
    repoUrl: tangledRepoUrl(ownerHandle, repoName),
    number: ref.id,
    title: rawTitle,
    bodyExcerpt: stripMarkdownExcerpt(rawBody),
    state: normalizeState(ticket.state ?? val?.state),
    authorDid,
    authorHandle: authorProfile?.handle,
    createdAt: safeString(val?.createdAt),
    commentCount: safeNumber(ticket.commentCount),
    labels: normalizeTopics(val?.labels),
    ...(targetBranch ? { targetBranch } : {}),
    ...(sourceBranch ? { sourceBranch } : {}),
    ...(matchingPatches.length > 0 ? { roundCount: matchingPatches.length } : {}),
  };
}

async function fetchTangledString(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "string" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeStringEmbed> {
  const authorDid = await resolveActorDid(ref.actor, signal);
  const authorHandle = await resolveHandleLabel(ref.actor, authorDid, signal);

  let uri = `at://${authorDid}/org.tangled.snippet.string/${ref.rkey}`;
  let recordValue: Record<string, unknown> | undefined;

  for (const collection of ["org.tangled.snippet.string", "sh.tangled.string"] as const) {
    const candidateUri = `at://${authorDid}/${collection}/${ref.rkey}`;
    try {
      const res = (await bobbin("org.tangled.string.getString", { uri: candidateUri }, signal)) as {
        uri?: unknown;
        value?: Record<string, unknown>;
      };
      if (res?.value && typeof res.value === "object") {
        uri = safeString(res.uri) ?? candidateUri;
        recordValue = res.value;
        break;
      }
    } catch {
      /* fall through to next collection or direct PDS read */
    }
  }

  if (!recordValue) {
    const doc = await resolveDidDocument(authorDid, signal).catch(() => ({ pdsUrl: undefined }));
    if (doc.pdsUrl) {
      for (const collection of ["org.tangled.snippet.string", "sh.tangled.string"] as const) {
        const rec = await fetchPdsRecord(doc.pdsUrl, authorDid, collection, ref.rkey, signal).catch(
          () => undefined,
        );
        if (rec?.value) {
          uri = rec.uri ?? `at://${authorDid}/${collection}/${ref.rkey}`;
          recordValue = rec.value;
          break;
        }
      }
    }
  }

  if (!recordValue) throw new Error("Tangled string not found.");
  const contents = typeof recordValue.contents === "string" ? recordValue.contents : "";
  const filename = safeString(recordValue.filename) ?? ref.rkey;
  if (!contents && !filename) throw new Error("Tangled string is empty.");

  const allLines = contents.replace(/\r\n/g, "\n").split("\n");
  const totalLines = contents ? allLines.length : 0;
  const byteSize = new TextEncoder().encode(contents).length;

  return {
    provider: "tangled",
    kind: "string",
    href,
    uri,
    authorHandle,
    authorDid,
    filename,
    description: safeString(recordValue.description),
    language: inferLanguageFromFilename(filename),
    codePreview: allLines.slice(0, MAX_PREVIEW_LINES),
    totalLines,
    byteSize,
    rawCode: contents,
    createdAt: safeString(recordValue.createdAt),
  };
}

async function fetchTangledUser(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "user" }>,
  href: string,
  signal?: AbortSignal,
): Promise<ForgeUserEmbed> {
  const did = await resolveActorDid(ref.actor, signal);
  const profileUri = `at://${did}/org.tangled.actor.profile/self`;
  const [profileRes, repos, stringsRes, bskyProfile] = await Promise.all([
    bobbin("org.tangled.actor.getProfile", { actor: profileUri }, signal).catch(() => undefined) as Promise<
      | {
          value?: {
            avatar?: unknown;
            description?: unknown;
            location?: unknown;
            pronouns?: unknown;
            links?: unknown;
            pinnedRepositories?: unknown;
          };
        }
      | undefined
    >,
    listActorRepos(did, signal).catch(() => []),
    bobbin("org.tangled.string.listStrings", { subject: did, limit: "20" }, signal).catch(
      () => undefined,
    ) as Promise<{ items?: unknown[]; total?: unknown } | undefined>,
    fetchBskyPublicProfile(did, signal),
  ]);

  const val = profileRes?.value;
  if (!val && repos.length === 0) {
    throw new Error("Tangled profile not found.");
  }

  const handle = bskyProfile?.handle ?? (!isDid(ref.actor) ? ref.actor : did);
  const pinnedDids = Array.isArray(val?.pinnedRepositories)
    ? val!.pinnedRepositories.filter((entry): entry is string => typeof entry === "string")
    : [];

  const repoByDid = new Map<string, TangledRepoItem>();
  for (const repo of repos) {
    const uri = safeString(repo.uri);
    const repoDid = uri ? repoDidFromManifestUri(uri) : undefined;
    if (repoDid) repoByDid.set(repoDid, repo);
  }

  const orderedRepos: TangledRepoItem[] = [];
  for (const pinnedDid of pinnedDids) {
    const hit = repoByDid.get(pinnedDid);
    if (hit) orderedRepos.push(hit);
  }
  for (const repo of repos) {
    if (orderedRepos.length >= 2) break;
    if (!orderedRepos.includes(repo)) orderedRepos.push(repo);
  }

  const pinnedRepos: ForgePinnedRepo[] = orderedRepos.slice(0, 2).flatMap(item => {
    const name = safeString(item.value?.declaration?.name);
    if (!name) return [];
    return [
      {
        name,
        description: safeString(item.value?.description),
        url: tangledRepoUrl(handle, name),
        defaultBranch: safeString(item.defaultBranch),
      },
    ];
  });

  const links = Array.isArray(val?.links) ? val!.links : [];
  const website = links.map(link => safeHttpsUrl(link)).find(Boolean);
  const stringCount =
    safeNumber(stringsRes?.total) ??
    (Array.isArray(stringsRes?.items) ? stringsRes.items.length : undefined);

  return {
    provider: "tangled",
    kind: "user",
    href,
    did,
    handle,
    displayName: bskyProfile?.displayName,
    avatarUrl: avatarFromBlob(did, val?.avatar) ?? bskyProfile?.avatar,
    description: safeString(val?.description) ?? bskyProfile?.description,
    location: safeString(val?.location),
    pronouns: safeString(val?.pronouns),
    website,
    repoCount: repos.length,
    stringCount,
    pinnedRepos,
  };
}

async function fetchTangledCommit(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "commit" }>,
  href: string,
  hint: TangledHint | undefined,
  signal?: AbortSignal,
): Promise<ForgeCommitEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const [{ detail }, ownerHandle] = await Promise.all([
    resolveTangledRepoRecord(ownerDid, ref.repo, signal),
    resolveHandleLabel(ref.actor, ownerDid, signal),
  ]);
  const repoName = safeString(detail.value?.declaration?.name) ?? ref.repo;
  const shortSha = ref.sha.slice(0, 7);
  const title = safeString(hint?.title) ?? `Commit ${shortSha}`;
  return {
    provider: "tangled",
    kind: "commit",
    href,
    ownerHandle,
    repoName,
    repoUrl: tangledRepoUrl(ownerHandle, repoName),
    sha: ref.sha,
    branch: safeString(detail.defaultBranch) ?? "main",
    title,
    body: stripMarkdownExcerpt(hint?.description, 180),
    diffLines: [],
  };
}

async function fetchTangledPipeline(
  ref: Extract<ForgeReference, { provider: "tangled"; kind: "pipeline" }>,
  href: string,
  hint: TangledHint | undefined,
  signal?: AbortSignal,
): Promise<ForgePipelineEmbed> {
  const ownerDid = await resolveActorDid(ref.actor, signal);
  const [{ detail }, ownerHandle] = await Promise.all([
    resolveTangledRepoRecord(ownerDid, ref.repo, signal),
    resolveHandleLabel(ref.actor, ownerDid, signal),
  ]);
  const repoName = safeString(detail.value?.declaration?.name) ?? ref.repo;
  return {
    provider: "tangled",
    kind: "pipeline",
    href,
    ownerHandle,
    repoName,
    repoUrl: tangledRepoUrl(ownerHandle, repoName),
    pipelineId: ref.id,
    spindle: normalizeSpindleLabel(detail.value?.spindle),
    branch: safeString(detail.defaultBranch) ?? "main",
    title: safeString(hint?.title) ?? `Spindle CI Pipelines · ${repoName}`,
    description: safeString(hint?.description) ?? safeString(detail.value?.description),
  };
}

export async function fetchTangledEmbed(
  ref: Extract<ForgeReference, { provider: "tangled" }>,
  href: string,
  hint: TangledHint | undefined,
  signal?: AbortSignal,
): Promise<ForgeEmbedMetadata> {
  switch (ref.kind) {
    case "repo":
      return fetchTangledRepo(ref, href, signal);
    case "issue":
    case "pull":
      return fetchTangledTicket(ref, href, signal);
    case "string":
      return fetchTangledString(ref, href, signal);
    case "user":
      return fetchTangledUser(ref, href, signal);
    case "commit":
      return fetchTangledCommit(ref, href, hint, signal);
    case "pipeline":
      return fetchTangledPipeline(ref, href, hint, signal);
  }
}
