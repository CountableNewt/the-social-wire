export type ForgeProvider = "tangled" | "knotless";

export type ForgeEmbedKind =
  | "repo"
  | "issue"
  | "pull"
  | "string"
  | "user"
  | "commit"
  | "pipeline";

export type TangledReference =
  | { provider: "tangled"; kind: "repo"; actor: string; repo: string; branch?: string; path?: string }
  | { provider: "tangled"; kind: "issue"; actor: string; repo: string; id: string }
  | { provider: "tangled"; kind: "pull"; actor: string; repo: string; id: string }
  | { provider: "tangled"; kind: "string"; actor: string; rkey: string }
  | { provider: "tangled"; kind: "commit"; actor: string; repo: string; sha: string }
  | { provider: "tangled"; kind: "pipeline"; actor: string; repo: string; id?: string }
  | { provider: "tangled"; kind: "user"; actor: string };

export type KnotlessReference =
  | { provider: "knotless"; kind: "repo"; actor: string; repo: string; branch?: string; path?: string }
  | { provider: "knotless"; kind: "issue"; actor: string; repo: string; author: string; rkey: string }
  | { provider: "knotless"; kind: "pull"; actor: string; repo: string; author: string; rkey: string }
  | { provider: "knotless"; kind: "commit"; actor: string; repo: string; sha: string }
  | { provider: "knotless"; kind: "user"; actor: string };

export type ForgeReference = TangledReference | KnotlessReference;

export type ForgeLanguageShare = {
  name: string;
  percentage: number;
  color?: string;
};

export type ForgeDiffLine = {
  kind: "add" | "del" | "context" | "hunk";
  lineNumber?: string;
  text: string;
};

export type ForgePinnedRepo = {
  name: string;
  description?: string;
  url: string;
  defaultBranch?: string;
  stars?: number;
};

export type ForgeRepoEmbed = {
  provider: ForgeProvider;
  kind: "repo";
  href: string;
  repoUri?: string;
  /** Tangled repository DID, used to load languages from the knot separately. */
  repoDid?: string;
  /** Stable key returned only for public Knotless repositories. */
  repoKey?: string;
  ownerHandle: string;
  ownerDid: string;
  ownerAvatarUrl?: string;
  name: string;
  description?: string;
  defaultBranch?: string;
  knot?: string;
  spindle?: string;
  website?: string;
  topics: string[];
  languages: ForgeLanguageShare[];
  stars?: number;
  forks?: number;
  openIssues?: number;
  openPulls?: number;
  latestCommit?: {
    sha: string;
    message: string;
    committedAt?: string;
  };
  cloneUrl?: string;
};

export type ForgeTicketEmbed = {
  provider: ForgeProvider;
  kind: "issue" | "pull";
  href: string;
  uri?: string;
  ownerHandle: string;
  repoName: string;
  repoUrl: string;
  number?: string;
  title: string;
  bodyExcerpt?: string;
  state: "open" | "closed" | "merged";
  authorHandle?: string;
  authorDid?: string;
  createdAt?: string;
  commentCount?: number;
  labels: string[];
  targetBranch?: string;
  sourceBranch?: string;
  roundCount?: number;
  additions?: number;
  deletions?: number;
  filesChanged?: number;
};

export type ForgeStringEmbed = {
  provider: "tangled";
  kind: "string";
  href: string;
  uri: string;
  authorHandle: string;
  authorDid: string;
  filename: string;
  description?: string;
  language?: string;
  codePreview: string[];
  totalLines: number;
  byteSize: number;
  rawCode: string;
  createdAt?: string;
};

export type ForgeUserEmbed = {
  provider: ForgeProvider;
  kind: "user";
  href: string;
  did: string;
  handle: string;
  displayName?: string;
  avatarUrl?: string;
  description?: string;
  location?: string;
  pronouns?: string;
  website?: string;
  repoCount?: number;
  stringCount?: number;
  followersCount?: number;
  followsCount?: number;
  pinnedRepos: ForgePinnedRepo[];
};

export type ForgeCommitEmbed = {
  provider: ForgeProvider;
  kind: "commit";
  href: string;
  ownerHandle: string;
  repoName: string;
  repoUrl: string;
  sha: string;
  branch?: string;
  title: string;
  body?: string;
  authorName?: string;
  committedAt?: string;
  additions?: number;
  deletions?: number;
  filesChanged?: number;
  diffFile?: string;
  diffLines: ForgeDiffLine[];
};

export type ForgePipelineEmbed = {
  provider: "tangled";
  kind: "pipeline";
  href: string;
  ownerHandle: string;
  repoName: string;
  repoUrl: string;
  pipelineId?: string;
  spindle?: string;
  branch?: string;
  title: string;
  description?: string;
};

export type ForgeEmbedMetadata =
  | ForgeRepoEmbed
  | ForgeTicketEmbed
  | ForgeStringEmbed
  | ForgeUserEmbed
  | ForgeCommitEmbed
  | ForgePipelineEmbed;
