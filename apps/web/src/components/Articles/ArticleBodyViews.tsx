"use client";

import { type ReactNode, type RefObject } from "react";
import type { BlockEditorHandle } from "@samclemente/markdown-editor";
import { MarkdownBodyViews, type MarkdownBodyMode } from "@/components/shared/MarkdownBodyViews";

export type ArticleBodyMode = MarkdownBodyMode;

export function ArticleBodyViews({ draftId, markdown, mode, onModeChange, onChange, editorRef, resolveImageURL, onImageFiles, readOnly, busy = false, controls }: {
  draftId: string;
  markdown: string;
  mode: ArticleBodyMode;
  onModeChange: (mode: ArticleBodyMode) => void;
  onChange: (markdown: string) => void;
  editorRef: RefObject<BlockEditorHandle | null>;
  resolveImageURL: (url: string) => string | undefined;
  onImageFiles: (files: File[], index?: number) => Promise<void>;
  readOnly: boolean;
  busy?: boolean;
  controls?: ReactNode;
}) {
  return <MarkdownBodyViews documentId={draftId} markdown={markdown} mode={mode} onModeChange={onModeChange} onChange={onChange} editorRef={editorRef} resolveImageURL={resolveImageURL} onImageFiles={onImageFiles} readOnly={readOnly} busy={busy} controls={controls} label="Article" viewerLabel="Article Viewer" />;
}
