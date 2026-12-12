"use client";

import { useQuery } from "@tanstack/react-query";
import { getLiveStreams } from "@/lib/livestream/streamplaceDirectory";

export function useLiveStreams() {
  return useQuery({
    queryKey: ["streamplace", "live-directory"],
    queryFn: ({ signal }) => getLiveStreams(signal),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
}
