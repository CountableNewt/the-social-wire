"use client";

import { useQuery } from "@tanstack/react-query";
import {
  fetchForgeEmbed,
  fetchTangledRepoLanguages,
  forgeEmbedReference,
} from "@/lib/forgeEmbed/forgeEmbedClient";

/** Fetches rich Tangled or Knotless forge embed metadata for a feed link. */
export function useForgeEmbed(
  href: string,
  enabled: boolean,
  hints?: { title?: string; description?: string },
) {
  const reference = forgeEmbedReference(href);
  const query = useQuery({
    queryKey: ["socialForgeEmbed", href],
    queryFn: ({ signal }) =>
      fetchForgeEmbed({
        href,
        titleHint: hints?.title,
        descriptionHint: hints?.description,
        signal,
      }),
    enabled: enabled && Boolean(reference),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  // Languages come from the repo's own knot, which can be far slower than the rest of the card.
  const tangledRepo =
    query.data?.kind === "repo" && query.data.provider === "tangled" ? query.data : undefined;
  const { data: languages } = useQuery({
    queryKey: [
      "socialForgeLanguages",
      tangledRepo?.knot,
      tangledRepo?.repoDid,
      tangledRepo?.defaultBranch,
    ],
    queryFn: ({ signal }) => fetchTangledRepoLanguages(tangledRepo!, signal),
    enabled: enabled && Boolean(tangledRepo?.knot && tangledRepo.repoDid),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = tangledRepo && languages?.length ? { ...tangledRepo, languages } : query.data;
  return { ...query, data, reference };
}
