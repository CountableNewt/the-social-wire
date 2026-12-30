"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Plus, XIcon } from "lucide-react";
import { useEuroskyTopic, useEuroskyTopicSearch } from "@/hooks/useEuroskyTopics";
import type { EuroskyTopicDraft } from "@/lib/euroskyTopics/topicDraft";
import {
  cleanEuroskyTopic,
  EUROSKY_TOPIC_MAX_GRAPHEMES,
  euroskyTopicKey,
  firstGraphemes,
  graphemeLength,
} from "@/lib/euroskyTopics/topicTag";

const SUGGEST_DELAY_MS = 200;

function useDebouncedString(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function SocialComposerTopicField({
  topic,
  disabled = false,
  onChange,
  onKnownSpelling,
}: {
  topic: EuroskyTopicDraft;
  disabled?: boolean;
  onChange: (value: string) => void;
  onKnownSpelling: (displayName: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const hashtagTopic = topic.followsHashtag ? topic.value : "";
  const settledHashtag = useDebouncedString(hashtagTopic, SUGGEST_DELAY_MS);
  const knownTopic = useEuroskyTopic(settledHashtag || undefined, !!settledHashtag);

  useEffect(() => {
    if (knownTopic.data?.displayName && hashtagTopic) {
      onKnownSpelling(knownTopic.data.displayName);
    }
  }, [knownTopic.data?.displayName, hashtagTopic, onKnownSpelling]);

  const debouncedTyped = useDebouncedString(open ? topic.value : "", SUGGEST_DELAY_MS);
  const suggestionsQuery = useEuroskyTopicSearch(debouncedTyped, open && !disabled);
  const suggestions = suggestionsQuery.data ?? [];

  const cleanedTyped = cleanEuroskyTopic(topic.value);
  const typedKey = euroskyTopicKey(cleanedTyped);
  const showSuggestions = open && !disabled && !!typedKey;
  const showExplanation = open && !disabled && !typedKey;
  const offerNew = showSuggestions && !suggestions.some(item => item.topic === typedKey);

  function handleInputChange(nextRaw: string) {
    const limited = graphemeLength(nextRaw) > EUROSKY_TOPIC_MAX_GRAPHEMES
      ? firstGraphemes(nextRaw, EUROSKY_TOPIC_MAX_GRAPHEMES)
      : nextRaw;
    onChange(limited);
  }

  function choose(value: string) {
    onChange(value);
    setOpen(false);
    inputRef.current?.blur();
  }

  return (
    <div className="relative flex flex-col gap-1.5">
      <div className="flex items-center gap-1 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1.5 focus-within:border-ring">
        <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          aria-label="Topic"
          placeholder="Add a Topic"
          value={topic.value}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={event => handleInputChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setOpen(false);
              inputRef.current?.blur();
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (suggestions.length > 0 && suggestions[0].topic === typedKey) {
                choose(suggestions[0].displayName);
              } else if (cleanedTyped) {
                choose(cleanedTyped);
              } else {
                setOpen(false);
              }
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
        />
        {topic.value ? (
          <button
            type="button"
            disabled={disabled}
            aria-label="Clear Topic"
            onMouseDown={event => event.preventDefault()}
            onClick={() => onChange("")}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}
      </div>

      {showExplanation ? (
        <p className="px-1 text-xs text-muted-foreground">
          Add a topic so people can find this post on the topic&apos;s page.
        </p>
      ) : null}

      {showSuggestions ? (
        <div
          role="listbox"
          aria-label="Topic Suggestions"
          className="flex max-h-56 flex-col overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md"
        >
          {suggestions.map(item => (
            <button
              key={item.topic}
              type="button"
              role="option"
              aria-selected={item.topic === typedKey}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(item.displayName)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-muted"
            >
              <span className="truncate font-medium">{item.displayName}</span>
              {item.postCount > 0 ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {item.postCount.toLocaleString()} {item.postCount === 1 ? "post" : "posts"}
                </span>
              ) : null}
            </button>
          ))}
          {offerNew ? (
            <button
              type="button"
              role="option"
              aria-selected={false}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(cleanedTyped)}
              className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-primary hover:bg-muted"
            >
              <Plus aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">Tag New Topic “{cleanedTyped}”</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
