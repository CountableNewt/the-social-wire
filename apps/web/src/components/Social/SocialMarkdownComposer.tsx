"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useId, useRef, useState, type ReactNode } from "react";
import type { BlockEditorHandle } from "@samclemente/markdown-editor";
import { MarkdownBodyViews, type MarkdownBodyMode } from "@/components/shared/MarkdownBodyViews";
import { SocialPeopleTextField } from "./SocialPeopleTextField";
import { SocialComposePreview } from "./SocialComposePreview";
import type { PeopleSuggestionActor } from "./SocialPeopleSuggestions";

export function SocialMarkdownComposer({ value, onChange, disabled = false, label: customLabel, placeholder = "What's Happening?", autoFocus = false, rows = 6, controls, suggestionActor }: {
  controls?: ReactNode;
  value: string; onChange: (text: string) => void; disabled?: boolean; label?: string; placeholder?: string; autoFocus?: boolean; rows?: number; suggestionActor?: PeopleSuggestionActor;
}) {
  const terms = useSocialTerminology();
  const label = customLabel ?? `${terms.post} Text`;
  const id = useId();
  const ref = useRef<BlockEditorHandle>(null);
  // Source mode keeps mention typeahead and quick, compact posting available.
  const [mode, setMode] = useState<MarkdownBodyMode>("markdown");
  return <div className="@container/editor min-w-0">
    <MarkdownBodyViews controls={controls} documentId={id} markdown={value} onChange={onChange} mode={mode} onModeChange={setMode} editorRef={ref} readOnly={disabled} busy={disabled} label={label} viewerLabel={`${terms.post} Viewer`} compact
      sourceEditor={<><label htmlFor={id} className="sr-only">{label}</label><SocialPeopleTextField suggestionActor={suggestionActor} id={id} autoFocus={autoFocus} value={value} disabled={disabled} onValueChange={onChange} rows={rows} placeholder={placeholder} className="w-full resize-y rounded-xl border border-border/60 bg-background/40 px-3 py-2.5 text-[15px] leading-relaxed outline-none transition-colors focus-visible:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring/30" /></>}
      viewer={<SocialComposePreview text={value} />} />
  </div>;
}
