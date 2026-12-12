import { getAppEnv } from "@/lib/appEnv";

/** Podcasts ship to Development first; Production opts in with NEXT_PUBLIC_PODCASTS_ENABLED=true. */
export function podcastsEnabled(): boolean {
  const configured = process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
  if (configured !== undefined) return configured === "true";
  return getAppEnv() !== "prod";
}
