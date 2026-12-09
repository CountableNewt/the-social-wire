"use client";

import { useId, useRef, useState } from "react";
import type { BlockEditorHandle } from "@samclemente/markdown-editor";
import { MarkdownBodyViews, type MarkdownBodyMode } from "@/components/shared/MarkdownBodyViews";
import { SocialPeopleTextField } from "./SocialPeopleTextField";
import { SocialComposePreview } from "./SocialComposePreview";
import type { PeopleSuggestionActor } from "./SocialPeopleSuggestions";

export function SocialMarkdownComposer({ value, onChange, disabled = false, label = "Post Text", placeholder = "What's Happening?", autoFocus = false, rows = 6, suggestionActor }: {
  value: string; onChange: (text: string) => void; disabled?: boolean; label?: string; placeholder?: string; autoFocus?: boolean; rows?: number; suggestionActor?: PeopleSuggestionActor;
}) {
  const id = useId();
  const ref = useRef<BlockEditorHandle>(null);
  // Source mode keeps mention typeahead and quick, compact posting available.
  const [mode, setMode] = useState<MarkdownBodyMode>("markdown");
  return <div className="min-w-0">
    <MarkdownBodyViews documentId={id} markdown={value} onChange={onChange} mode={mode} onModeChange={setMode} editorRef={ref} readOnly={disabled} busy={disabled} label={label} viewerLabel="Post Viewer" compact
      sourceEditor={<><label htmlFor={id} className="sr-only">{label}</label><SocialPeopleTextField suggestionActor={suggestionActor} id={id} autoFocus={autoFocus} value={value} disabled={disabled} onValueChange={onChange} rows={rows} placeholder={placeholder} className="w-full resize-y rounded-xl border bg-background p-3 font-mono text-base leading-relaxed" /></>}
      viewer={<SocialComposePreview text={value} />} />
    <p className="mt-2 text-xs text-muted-foreground">Markdown formatting is preserved. Clients without Markdown support show the syntax.</p>
  </div>;
}
