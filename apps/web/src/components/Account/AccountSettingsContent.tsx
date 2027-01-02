"use client";

import { BookOpen, ChevronDown, Database, Headphones, Palette, ShieldCheck, UserRound } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { version } from "../../../package.json";
import { Button } from "@/components/ui/button";
import { AccountProfileSettings } from "./AccountProfileSettings";
import { SocialTerminologySettings } from "./SocialTerminologySettings";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { ArticleModerationSettingsSection } from "./ArticleModerationSettingsSection";
import { FollowingSettings } from "./FollowingSettings";
import { FeedSettingsSection } from "./FeedSettingsSection";
import { ModeratedAccountsSection } from "./ModeratedAccountsSection";
import { OpmlImportSection } from "./OpmlImportSection";
import { PDSReadStateSettingsSection } from "./PDSReadStateSettingsSection";
import { PersonalSpaceCleanupNotice } from "./PersonalSpaceCleanupNotice";
import { PrivateContentSettingsSection } from "./PrivateContentSettingsSection";
import { SocialAppViewSwitcher } from "@/components/Social/SocialAppViewSwitcher";
import { SocialHomeAccountSwitcherSettings } from "./SocialHomeAccountSwitcherSettings";
import { SocialModerationSettingsSection } from "./SocialModerationSettingsSection";
import { TrustedVerifiersSettingsSection } from "./TrustedVerifiersSettingsSection";
import { PodcastSettingsSection } from "./PodcastSettingsSection";
import { settingsCategoryForHash } from "./settingsAnchor";

const categories = [
  {
    id: "reading",
    label: "Reading & Feeds",
    summary: "Article behavior and sidebar visibility",
    Icon: BookOpen,
    render: () => <><FollowingSettings /><FeedSettingsSection /></>,
  },
  {
    id: "podcasts",
    label: "Podcasts",
    summary: "Playback defaults and OPML subscriptions",
    Icon: Headphones,
    render: () => <PodcastSettingsSection />,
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
    summary: "Mutes, blocks, labelers, and verification",
    Icon: ShieldCheck,
    render: () => <>
      <ArticleModerationSettingsSection />
      <SocialModerationSettingsSection />
      <ModeratedAccountsSection />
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
      <SocialHomeAccountSwitcherSettings />
      <SocialAppViewSwitcher />
    </>,
  },
] as const;

type Category = (typeof categories)[number]["id"];

export function AccountSettingsContent({ compact = false }: { compact?: boolean }) {
  const prefix = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Category | null>("reading");
  const [anchor, setAnchor] = useState("");
  // A visited panel keeps its in-progress forms and import results when switching categories.
  const [visited, setVisited] = useState<ReadonlySet<Category>>(() => new Set(["reading"]));

  const selectCategory = useCallback((id: Category | null) => {
    if (!compact && panel.current) panel.current.scrollTop = 0;
    setSelected(id);
    if (id) setVisited(previous => previous.has(id) ? previous : new Set([...previous, id]));
  }, [compact]);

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
  }, [selectCategory]);

  useLayoutEffect(() => {
    if (!anchor || selected !== settingsCategoryForHash(anchor)) return;
    const target = document.getElementById(anchor.slice(1));
    const pane = panel.current;
    if (!target || !pane) return;
    if (compact) {
      target.scrollIntoView?.({ block: "start" });
    } else if (pane.contains(target)) {
      // Keep deep links inside the panel so the account header stays in place.
      const inset = parseFloat(window.getComputedStyle(pane).paddingTop) || 0;
      pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - inset;
    }
  }, [selected, anchor, compact]);

  const release = <p className="col-span-full px-2 py-3 text-xs tabular-nums text-muted-foreground">The Social Wire v{version}</p>;

  return <div id="settings" className={compact ? "min-w-0 w-full wrap-anywhere" : "@container/settings mx-auto flex min-h-0 min-w-0 wrap-anywhere w-full max-w-5xl flex-1 flex-col"}>
    <PersonalSpaceCleanupNotice />
    <div className={compact ? "px-3 py-2 sm:px-5" : "grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,auto)_minmax(0,1fr)] px-4 @[44rem]/settings:grid-cols-[minmax(12rem,max-content)_minmax(0,1fr)] @[44rem]/settings:grid-rows-1 @[44rem]/settings:gap-6 @[44rem]/settings:px-6"}>
      {!compact && <nav aria-label="Settings Categories" className="grid min-w-0 max-h-[40svh] grid-cols-2 gap-1 overflow-y-auto border-b py-2 @[36rem]/settings:grid-cols-3 @[44rem]/settings:flex @[44rem]/settings:max-h-none @[44rem]/settings:my-4 @[44rem]/settings:min-h-0 @[44rem]/settings:flex-col @[44rem]/settings:pt-0 @[44rem]/settings:border-r @[44rem]/settings:border-b-0 @[44rem]/settings:pr-3">
        {categories.map(({ id, label, Icon }) => <Button key={id} variant={selected === id ? "selected" : "ghost"} aria-pressed={selected === id} aria-controls={prefix + id} className="h-auto min-h-9 min-w-0 shrink-0 justify-start px-2 py-1.5 text-left whitespace-normal" onClick={() => selectCategory(id)}>
          <Icon aria-hidden="true" />{label}
        </Button>)}
        {release}
      </nav>}
      <div ref={panel} className={compact ? "divide-y" : "min-h-0 min-w-0 overflow-y-auto overscroll-contain scroll-pt-4 pt-4 pb-[calc(1.5rem+var(--mobile-navigation-clearance,0px))]"}>
        {categories.map(({ id, label, summary, Icon, render }) => {
          const active = selected === id;
          return <div key={id}>
            {compact && <h2><Button variant={active ? "selected" : "ghost"} aria-label={label} aria-expanded={active} aria-controls={prefix + id}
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
        {compact && release}
      </div>
    </div>
  </div>;
}
