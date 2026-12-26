"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { ModerationOpts } from "@atproto/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localizedSocialLabel, socialLabelOptions, socialLabelVisibility, type SocialLabeler, type SocialLabelerChange } from "@/lib/socialModerationClient";

const pageSize = 10;
type ListState = { query: string; page: number; collapsed: boolean };
const ListMemory = createContext<Map<string, ListState> | null>(null);

// Membership changes can briefly unmount the list while safety data reloads.
// Retain only navigation state within the current account's screen.
export function SocialLabelListProvider({ children }: { children: ReactNode }) {
  const [memory] = useState(() => new Map<string, ListState>());
  return <ListMemory.Provider value={memory}>{children}</ListMemory.Provider>;
}

export function SocialLabelList({ labeler, moderation, busy, pending, onChange }: {
  labeler: SocialLabeler;
  moderation: ModerationOpts;
  busy: boolean;
  pending?: SocialLabelerChange;
  onChange: (change: SocialLabelerChange) => void;
}) {
  const memory = useContext(ListMemory);
  const [state, setState] = useState(() => memory?.get(labeler.did) ?? { query: "", page: 0, collapsed: false });
  function update(patch: Partial<ListState>) {
    const next = { ...state, ...patch };
    memory?.set(labeler.did, next);
    setState(next);
  }
  const rows = useMemo(() => {
    const languages = typeof navigator === "undefined" ? ["en"] : navigator.languages;
    const seen = new Set<string>();
    return labeler.definitions.flatMap(definition => {
      if (seen.has(definition.identifier)) return [];
      seen.add(definition.identifier);
      const { name, description } = localizedSocialLabel(definition, languages);
      return [{ definition, name, description, search: [name, description, definition.identifier].join(" ").toLowerCase() }];
    });
  }, [labeler.definitions]);
  const query = state.query.trim().toLowerCase();
  const large = rows.length > pageSize;
  const matches = useMemo(() => large && query ? rows.filter(row => row.search.includes(query)) : rows, [large, rows, query]);
  const page = Math.max(0, Math.min(state.page, Math.ceil(matches.length / pageSize) - 1));
  const start = page * pageSize;
  const end = Math.min(start + pageSize, matches.length);
  if (!rows.length) return null;

  return <div className="@container min-w-0">
    {large && <div className="flex flex-wrap items-center gap-2">
      {!state.collapsed && <Input type="search" className="min-w-32 flex-1" aria-label="Search Labels" placeholder="Search Labels" value={state.query}
        onChange={event => update({ query: event.target.value, page: 0 })} />}
      <Button size="sm" variant="ghost" aria-expanded={!state.collapsed} onClick={() => update({ collapsed: !state.collapsed })}>
        {state.collapsed ? `Show ${rows.length} Labels` : "Collapse Labels"}
      </Button>
    </div>}
    {(!large || !state.collapsed) && <>
      {large && <div className="flex flex-wrap items-center gap-2 py-2">
        <span role="status" className="mr-auto text-xs tabular-nums text-muted-foreground">
          {matches.length ? matches.length === 1 ? "1 Label" : `${start + 1}–${end} of ${matches.length} Labels` : "No Matching Labels"}
        </span>
        {matches.length > pageSize && <>
          <Button size="sm" variant="outline" disabled={!page} onClick={() => update({ page: page - 1 })}>Previous</Button>
          <Button size="sm" variant="outline" disabled={end === matches.length} onClick={() => update({ page: page + 1 })}>Next</Button>
        </>}
      </div>}
      <div className="divide-y">
        {matches.slice(start, end).map(({ definition, name, description }) => {
          const options = socialLabelOptions(definition);
          const current = socialLabelVisibility(definition, moderation);
          const saving = pending?.type === "label" && pending.did === labeler.did && pending.label === definition.identifier;
          const selected = saving ? pending.visibility : current.visibility;
          return <div aria-busy={saving} role="group" aria-label={name} key={definition.identifier} className="flex flex-col gap-2 py-3 @lg:flex-row @lg:items-center @lg:justify-between">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-sm font-medium">{name}</p>
              {description && <p className="text-xs text-muted-foreground">{description}</p>}
              {current.disabled && <p className="text-xs text-muted-foreground">{definition.flags.includes("adult") && !moderation.prefs.adultContentEnabled ? "Adult Content Is Disabled." : "This Label Cannot Be Changed."}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-1">
              {(["ignore", "warn", "hide"] as const).map(visibility => options[visibility] && <Button
                key={visibility} size="sm" disabled={current.disabled || (busy && !pending)} aria-disabled={busy || current.disabled}
                variant={selected === visibility ? "default" : "outline"} aria-pressed={selected === visibility}
                onClick={() => !busy && onChange({ type: "label", did: labeler.did, label: definition.identifier, visibility })}>
                {options[visibility]}
              </Button>)}
            </div>
          </div>;
        })}
      </div>
    </>}
  </div>;
}
