"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { MyPublicationsSection } from "./MyPublicationsSection";
import { ProfileTimeline } from "./ProfileTimeline";
import type { ProfileSection } from "@/lib/blueskyProfileClient";

const ownSections = ["posts", "replies", "media", "likes", "publications"] as const;
const otherSections = ["posts", "replies", "media", "likes"] as const;
export function ProfileContent({ actor, own = true, labelSettings }: { labelSettings?: ReactNode; actor?: string; own?: boolean }) {
  const terms = useSocialTerminology();
  const sectionLabel = (section: string) => section === "posts" ? terms.posts : section.charAt(0).toUpperCase() + section.slice(1);
  const hasLabels = !!labelSettings;
  const sections = useMemo(() => {
    const tabs = own ? ownSections : otherSections;
    return hasLabels ? ["labels", ...tabs] as const : tabs;
  }, [own, hasLabels]);
  const [selected, setSelected] = useState<ProfileSection | "publications" | "labels">(hasLabels ? "labels" : "posts");
  useEffect(() => {
    const sync = () => {
      const section = window.location.hash.slice(1);
      if (sections.some(value => value === section)) setSelected(section as typeof selected);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [sections]);
  return <>
    <div className="sticky top-2 z-10 mx-auto w-full max-w-2xl px-3 py-2 sm:px-4">
    <nav aria-label="Profile Content" className={`overflow-x-auto p-3 ${floatingGlassClasses}`}>
      <div className="mx-auto flex w-max gap-2">
        {sections.map(section => <Button key={section} variant={selected === section ? "default" : "outline"} className="shrink-0 rounded-full" aria-pressed={selected === section} onClick={() => {
          setSelected(section);
          window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${section}`);
        }}>
          {sectionLabel(section)}
        </Button>)}
      </div>
    </nav>
    </div>
    <section aria-label={`${sectionLabel(selected)} Content`}>
      {selected === "labels" ? labelSettings : selected === "publications" ? <MyPublicationsSection /> : <ProfileTimeline key={`${actor ?? "viewer"}:${selected}`} section={selected} actor={actor} />}
    </section>
  </>;
}
