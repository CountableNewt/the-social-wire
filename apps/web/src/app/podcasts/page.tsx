"use client";

import { useAuth } from "@/hooks/useAuth";
import { notFound } from "next/navigation";
import { PodcastLibrary } from "@/components/Podcasts/PodcastLibrary";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

export default function PodcastsPage() {
  const { session } = useAuth();
  if (!podcastsEnabled()) notFound();
  return <PodcastLibrary key={session?.did} />;
}
