"use client";

import { useId, useMemo, type ReactNode, type RefObject } from "react";
import { BlockDocumentRenderer, MarkdownBlockEditor, importMarkdownDocument, type BlockEditorHandle } from "@samclemente/markdown-editor";
import { Button } from "@/components/ui/button";

export type MarkdownBodyMode = "editor" | "markdown" | "viewer";

/** One Markdown value drives the visual editor, source editor, and reader. */
export function MarkdownBodyViews({ documentId, markdown, mode, onModeChange, onChange, editorRef, resolveImageURL, onImageFiles, readOnly, busy = false, controls, label, viewerLabel, sourceEditor, viewer, compact = false }: {
  documentId: string;
  markdown: string;
  mode: MarkdownBodyMode;
  onModeChange: (mode: MarkdownBodyMode) => void;
  onChange: (markdown: string) => void;
  editorRef: RefObject<BlockEditorHandle | null>;
  resolveImageURL?: (url: string) => string | undefined;
  onImageFiles?: (files: File[], index?: number) => Promise<void>;
  readOnly: boolean;
  busy?: boolean;
  controls?: ReactNode;
  label: string;
  viewerLabel: string;
  sourceEditor?: ReactNode;
  viewer?: ReactNode;
  compact?: boolean;
}) {
  const id = useId();
  const document = useMemo(() => mode === "viewer" && viewer === undefined ? importMarkdownDocument(markdown) : undefined, [markdown, mode, viewer]);
  return <>
    <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label={`${label} View`}>
      {(["editor", "markdown", "viewer"] as const).map(value => <Button key={value} type="button" disabled={busy} variant={mode === value ? "secondary" : "ghost"} size="sm" aria-pressed={mode === value} aria-controls={id} onClick={() => onModeChange(value)}>{value === "editor" ? "Editor" : value === "markdown" ? "Markdown" : viewerLabel}</Button>)}
      {controls}
    </div>
    <div id={id} className={`article-body typeset-block-editor min-w-0 ${compact ? "[&_[contenteditable]]:min-h-20" : ""}`}>
      {mode === "editor" ? <div aria-label={`${label} Editor`} className={readOnly ? "pointer-events-none opacity-80" : undefined} inert={readOnly || undefined}>
        <MarkdownBlockEditor key={documentId} ref={editorRef} value={markdown} onChange={onChange} resolveImageURL={resolveImageURL} onImageFiles={onImageFiles} />
      </div> : mode === "markdown" ? sourceEditor ?? <textarea aria-label={`${label} Markdown`} value={markdown} onChange={event => onChange(event.target.value)} disabled={readOnly} spellCheck={false} className="min-h-80 w-full resize-y rounded-lg border bg-background p-3 font-mono text-sm leading-relaxed [tab-size:2]" /> : viewer ?? <article aria-label={viewerLabel} className="article-content min-w-0 py-2"><BlockDocumentRenderer document={document!} resolveImageURL={resolveImageURL} /></article>}
    </div>
  </>;
}
