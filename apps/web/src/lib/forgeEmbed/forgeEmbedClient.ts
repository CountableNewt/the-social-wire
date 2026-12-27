import { isIsolatedAtprotoNetwork } from "@/lib/atprotoNetwork";
import type { ForgeEmbedMetadata } from "./forgeEmbedTypes";
import { forgeEmbedReference } from "./forgeReference";
import { fetchKnotlessEmbed } from "./knotlessEmbedFetcher";
import { fetchTangledEmbed } from "./tangledEmbedFetcher";

export { forgeEmbedReference } from "./forgeReference";
export { fetchTangledRepoLanguages } from "./tangledEmbedFetcher";
export type {
  ForgeCommitEmbed,
  ForgeDiffLine,
  ForgeEmbedKind,
  ForgeEmbedMetadata,
  ForgeLanguageShare,
  ForgePinnedRepo,
  ForgePipelineEmbed,
  ForgeProvider,
  ForgeReference,
  ForgeRepoEmbed,
  ForgeStringEmbed,
  ForgeTicketEmbed,
  ForgeUserEmbed,
} from "./forgeEmbedTypes";

/** Resolves rich embed metadata for a public Tangled or Knotless URL. */
export async function fetchForgeEmbed(args: {
  href: string;
  titleHint?: string;
  descriptionHint?: string;
  signal?: AbortSignal;
}): Promise<ForgeEmbedMetadata | undefined> {
  const reference = forgeEmbedReference(args.href);
  if (!reference || isIsolatedAtprotoNetwork()) return undefined;
  if (reference.provider === "tangled") {
    return fetchTangledEmbed(
      reference,
      args.href,
      { title: args.titleHint, description: args.descriptionHint },
      args.signal,
    );
  }
  return fetchKnotlessEmbed(reference, args.href, args.signal);
}
