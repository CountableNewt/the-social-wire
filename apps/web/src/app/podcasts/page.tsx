"use client";

import { useAuth } from "@/hooks/useAuth";
import { PodcastLibrary } from "@/components/Podcasts/PodcastLibrary";

export default function PodcastsPage() {
  const { session } = useAuth();
  return <PodcastLibrary key={session?.did} />;
}
