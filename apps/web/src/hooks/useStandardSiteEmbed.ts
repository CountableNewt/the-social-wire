"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchStandardSiteEmbed } from "@/lib/standardSiteEmbedClient";

/** standard.site article metadata for a link, shared by feed cards and composer previews. */
export function useStandardSiteEmbed(href: string | undefined) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  return useQuery({
    queryKey: ["socialStandardSiteEmbed", session?.did, oauthSessionReloadSeq, href],
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to load article details.");
      return fetchStandardSiteEmbed(oauth, href!, signal);
    },
    enabled: !!session && !!href,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
