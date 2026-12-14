"use client";

import { BookOpen, ChevronDown, Database, Palette, ShieldCheck, UserRound } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { AccountProfileSettings } from "./AccountProfileSettings";
import { SocialTerminologySettings } from "./SocialTerminologySettings";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { ArticleModerationSettingsSection } from "./ArticleModerationSettingsSection";
import { FeedSettingsSection } from "./FeedSettingsSection";
import { OpmlImportSection } from "./OpmlImportSection";
import { PDSReadStateSettingsSection } from "./PDSReadStateSettingsSection";
import { PersonalSpaceCleanupNotice } from "./PersonalSpaceCleanupNotice";
import { PrivateContentSettingsSection } from "./PrivateContentSettingsSection";
import { SocialAppViewSwitcher } from "@/components/Social/SocialAppViewSwitcher";
import { SocialModerationSettingsSection } from "./SocialModerationSettingsSection";
import { TrustedVerifiersSettingsSection } from "./TrustedVerifiersSettingsSection";
import { settingsCategoryForHash } from "./settingsAnchor";

const categories = [
  {
    id: "reading",
    label: "Reading & Feeds",
    summary: "Article behavior and sidebar visibility",
    Icon: BookOpen,
    render: () => <FeedSettingsSection />,
  },
  {
    id: "appearance",
    label: "Appearance",
    summary: "Theme, fonts, and Social terminology",
    Icon: Palette,
    render: () => <><AppearanceSettingsSection /><SocialTerminologySettings /></>,
  },
  {
    id: "moderation",
    label: "Moderation & Trust",
    summary: "Warnings, labelers, and verification",
    Icon: ShieldCheck,
    render: () => <>
      <ArticleModerationSettingsSection />
      <SocialModerationSettingsSection />
      <TrustedVerifiersSettingsSection />
    </>,
  },
  {
    id: "storage",
    label: "Import & Storage",
    summary: "Subscriptions, read history, and drafts",
    Icon: Database,
    render: () => <>
      <OpmlImportSection />
      <PDSReadStateSettingsSection />
      <PrivateContentSettingsSection />
    </>,
  },
  {
    id: "account",
    label: "Account",
    summary: "Profile, AppView, and sign-in",
    Icon: UserRound,
    render: () => <>
      <AccountProfileSettings />
      <SocialAppViewSwitcher />
    </>,
  },
] as const;

type Category = (typeof categories)[number]["id"];

export function AccountSettingsContent({ compact = false }: { compact?: boolean }) {
  const prefix = useId();
  const [selected, setSelected] = useState<Category | null>("reading");
  const [anchor, setAnchor] = useState("");
  // A visited panel keeps its in-progress forms and import results when switching categories.
  const [visited, setVisited] = useState<ReadonlySet<Category>>(() => new Set(["reading"]));

  const selectCategory = (id: Category | null) => {
    setSelected(id);
    if (id) setVisited(previous => previous.has(id) ? previous : new Set([...previous, id]));
  };

  useEffect(() => {
    const followHash = () => {
      const hash = window.location.hash;
      const category = settingsCategoryForHash(hash);
      if (category) selectCategory(category);
      setAnchor(hash);
    };
    followHash();
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, []);

  useEffect(() => {
    if (!anchor || selected !== settingsCategoryForHash(anchor)) return;
    const frame = requestAnimationFrame(() => document.getElementById(anchor.slice(1))?.scrollIntoView?.({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [selected, anchor]);

  return <div id="settings" className="mx-auto w-full max-w-5xl">
    <PersonalSpaceCleanupNotice />
    <div className={compact ? "px-3 py-2 sm:px-5" : "grid min-w-0 gap-5 p-4 md:grid-cols-[minmax(12rem,max-content)_minmax(0,1fr)] md:gap-6 md:p-6"}>
      {!compact && <nav aria-label="Settings Categories" className="flex min-w-0 gap-1 overflow-x-auto border-b pb-2 md:sticky md:top-4 md:flex-col md:self-start md:border-r md:border-b-0 md:pr-3">
        {categories.map(({ id, label, Icon }) => <Button key={id} variant={selected === id ? "secondary" : "ghost"} aria-pressed={selected === id} aria-controls={prefix + id} className="justify-start" onClick={() => selectCategory(id)}>
          <Icon aria-hidden="true" />{label}
        </Button>)}
      </nav>}
      <div className={compact ? "divide-y" : "min-w-0"}>
        {categories.map(({ id, label, summary, Icon, render }) => {
          const active = selected === id;
          return <div key={id}>
            {compact && <h2><Button variant="ghost" aria-label={label} aria-expanded={active} aria-controls={prefix + id}
              className="h-auto min-h-14 w-full justify-start gap-3 py-2 text-left whitespace-normal" onClick={() => selectCategory(active ? null : id)}>
              <Icon aria-hidden="true" /><span className="min-w-0 flex-1">{label}<span className="block text-xs font-normal text-muted-foreground">{summary}</span></span>
              <ChevronDown aria-hidden="true" className={active ? "rotate-180" : ""} />
            </Button></h2>}
            <section id={prefix + id} aria-label={label} hidden={!active}>
              {visited.has(id) && <div className={compact ? "flex min-w-0 flex-col gap-4 pb-5" : "flex min-w-0 flex-col gap-4"}>
                {!compact && id !== "appearance" && <h2 className="text-xl font-bold tracking-tight">{label}</h2>}
                {render()}
              </div>}
            </section>
          </div>;
        })}
      </div>
    </div>
  </div>;
}
