"use client";

import { notFound } from "next/navigation";
import { PodcastLibrary } from "@/components/Podcasts/PodcastLibrary";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

export default function PodcastsPage() {
  if (!podcastsEnabled()) notFound();
  return <PodcastLibrary />;
}
