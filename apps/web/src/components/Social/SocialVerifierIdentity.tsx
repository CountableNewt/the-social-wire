"use client";

import { useQuery } from "@tanstack/react-query";
import { resolveVerifierProfile } from "@/lib/socialVerification";

export function SocialVerifierIdentity({ did, color }: { did: string; color?: string }) {
  const { data } = useQuery({
    queryKey: ["verificationIssuerProfile", did],
    queryFn: ({ signal }) => resolveVerifierProfile(did, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const profile = data?.did === did ? data : undefined;
  return <li className="break-words [overflow-wrap:anywhere]">
    <span aria-hidden="true" className="mr-1 inline-block size-2 rounded-full bg-primary" style={{ backgroundColor: color }} />
    {profile ? <>{profile.displayName ? `${profile.displayName} ` : ""}@{profile.handle}</> : did}
  </li>;
}
