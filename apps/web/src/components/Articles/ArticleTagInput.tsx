"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  appendArticleTags,
  consumeDelimitedArticleTags,
  hasArticleTagDelimiter,
  normalizeArticleTags,
  splitArticleTagInput,
} from "@/lib/articles/articleTags";
import { cn } from "@/lib/utils";
import { ArticleTagChip } from "./ArticleTagChip";

function sameTags(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((tag, index) => tag === right[index]);
}

export function ArticleTagInput({
  tags,
  onChange,
  disabled = false,
  ariaLabel = "Article Tags",
  placeholder = "Add Tags",
  onPendingChange,
}: {
  tags: readonly string[];
  onChange: (tags: string[]) => void;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  onPendingChange?: (pending: string) => void;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draftInput, setDraftInput] = useState("");
  const normalizedTags = useMemo(() => normalizeArticleTags(tags), [tags]);

  function updateDraftInput(next: string) {
    setDraftInput(next);
    onPendingChange?.(next);
  }

  function commitValue(raw: string) {
    const tokens = splitArticleTagInput(raw);
    if (tokens.length > 0) {
      const updated = appendArticleTags(normalizedTags, tokens);
      if (!sameTags(normalizedTags, updated)) onChange(updated);
    }
    updateDraftInput("");
  }

  function removeTag(tag: string) {
    if (disabled) return;
    onChange(normalizedTags.filter(item => item !== tag));
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    if (disabled) return;
    const { committed, remainder } = consumeDelimitedArticleTags(event.target.value);
    if (committed.length > 0) {
      const updated = appendArticleTags(normalizedTags, committed);
      if (!sameTags(normalizedTags, updated)) onChange(updated);
    }
    updateDraftInput(remainder);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (disabled || event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === "," || event.key === " ") {
      event.preventDefault();
      if (draftInput.trim()) commitValue(draftInput);
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (draftInput.trim()) {
        event.preventDefault();
        commitValue(draftInput);
      }
      return;
    }
    if (event.key === "Backspace" && draftInput === "" && normalizedTags.length > 0) {
      event.preventDefault();
      onChange(normalizedTags.slice(0, -1));
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    if (disabled) return;
    const pasted = event.clipboardData?.getData("text");
    if (!pasted || !hasArticleTagDelimiter(pasted)) return;
    event.preventDefault();
    const input = event.currentTarget;
    const start = input.selectionStart ?? draftInput.length;
    const end = input.selectionEnd ?? draftInput.length;
    const combined = `${draftInput.slice(0, start)}${pasted}${draftInput.slice(end)}`;
    commitValue(combined);
  }

  function handleBlur() {
    if (disabled) return;
    if (draftInput.trim()) {
      commitValue(draftInput);
    } else if (draftInput) {
      updateDraftInput("");
    }
  }

  return (
    <div className="space-y-1 text-sm">
      <label htmlFor={inputId} className="block">Tags</label>
      <div
        data-slot="article-tag-input"
        aria-disabled={disabled || undefined}
        onClick={event => {
          if (disabled) return;
          if (event.target === event.currentTarget) inputRef.current?.focus();
        }}
        className={cn(
          "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-xl border border-input bg-card/80 px-2.5 py-1.5 text-base shadow-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/45 md:text-sm dark:bg-input/30",
          disabled && "cursor-not-allowed bg-input/50 opacity-50 dark:bg-input/80",
        )}
      >
        {normalizedTags.map(tag => (
          <ArticleTagChip
            key={tag}
            tag={tag}
            disabled={disabled}
            onRemove={() => removeTag(tag)}
          />
        ))}
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          aria-label={ariaLabel}
          placeholder={normalizedTags.length ? undefined : placeholder}
          value={draftInput}
          disabled={disabled}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onBlur={handleBlur}
          className="min-w-20 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
        />
      </div>
    </div>
  );
}
