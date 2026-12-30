import { Suspense } from "react";
import { SocialTopicPage } from "@/components/Social/SocialTopicPage";
import { SocialTimelineSkeleton } from "@/components/Social/SocialTimelineSkeleton";

export default function Page() {
  return <Suspense fallback={<SocialTimelineSkeleton />}><SocialTopicPage /></Suspense>;
}
