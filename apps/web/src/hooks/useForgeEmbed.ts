"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchForgeEmbed, forgeEmbedReference } from "@/lib/forgeEmbed/forgeEmbedClient";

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
  return { ...query, reference };
}
