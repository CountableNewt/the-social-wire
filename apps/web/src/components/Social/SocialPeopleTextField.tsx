"use client";

import { forwardRef, useId, useRef, useState, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { insertSocialCashtag, socialCashtagAtCaret } from "@/lib/socialCashtagTypeahead";
import { insertSocialMention, socialMentionAtCaret } from "@/lib/socialMentionTypeahead";
import { SocialCashtagSuggestions } from "./SocialCashtagSuggestions";
import { SocialPeopleSuggestions, type PeopleSuggestionActor, type PeopleSuggestionControl } from "./SocialPeopleSuggestions";

type FieldProps = {
  suggestionActor?: PeopleSuggestionActor;
  recipient?: boolean;
  enableCashtags?: boolean;
  suggestionPlacement?: "inline" | "above" | "below";
  onValueChange: (value: string) => void;
} & (TextareaHTMLAttributes<HTMLTextAreaElement> & InputHTMLAttributes<HTMLInputElement>);

export const SocialPeopleTextField = forwardRef<HTMLTextAreaElement, FieldProps>(function SocialPeopleTextField(
  { suggestionActor, recipient = false, enableCashtags = true, suggestionPlacement, onValueChange, ...props },
  ref,
) {
  const element = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const suggestions = useRef<PeopleSuggestionControl>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const id = useId();
  const [activeId, setActiveId] = useState<string>();
  const text = String(props.value ?? "");
  const mentionRange = recipient ? undefined : socialMentionAtCaret(text, caret);
  const cashtagRange = recipient || !enableCashtags || mentionRange ? undefined : socialCashtagAtCaret(text, caret);
  const kind = recipient || mentionRange ? "people" : cashtagRange ? "cashtag" : undefined;
  const query = recipient ? text.replace(/^@/, "").trim() : mentionRange?.query ?? cashtagRange?.query;
  const token = `${text}:${caret}`;
  const visible = focused && !props.disabled && !!kind && query !== undefined && (!recipient || (!!query && !query.startsWith("did:"))) && dismissed !== token;

  function applyReplacement(next: { text: string; caret: number }) {
    const input = element.current;
    if (!input) return;
    onValueChange(next.text);
    setDismissed(`${next.text}:${next.caret}`);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
      setCaret(next.caret);
    });
  }

  const common = {
    ...props,
    ref: (value: HTMLTextAreaElement | HTMLInputElement | null) => {
      element.current = value;
      if (typeof ref === "function") ref(value as HTMLTextAreaElement | null);
      else if (ref) ref.current = value as HTMLTextAreaElement | null;
    },
    role: recipient ? "combobox" : "textbox",
    "aria-autocomplete": "list" as const,
    "aria-haspopup": "listbox" as const,
    "aria-controls": visible ? id : undefined,
    "aria-expanded": visible,
    "aria-activedescendant": visible ? activeId : undefined,
    onFocus: (event: React.FocusEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      setFocused(true);
      setCaret(event.target.selectionStart ?? 0);
      props.onFocus?.(event);
    },
    onBlur: (event: React.FocusEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      setFocused(false);
      props.onBlur?.(event);
    },
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      setCaret(event.target.selectionStart ?? 0);
      onValueChange(event.target.value);
      props.onChange?.(event);
    },
    onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      setCaret(event.currentTarget.selectionStart ?? 0);
      props.onSelect?.(event);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      if (visible && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && suggestions.current?.keyDown(event.key)) {
        event.preventDefault();
        return;
      }
      props.onKeyDown?.(event);
    },
  };

  return <div className={`relative min-w-0 ${recipient ? "w-full" : "flex-1"}`}>
    {recipient ? <input {...common} /> : <textarea {...common} />}
    {visible && kind === "people" ? <SocialPeopleSuggestions
      key={`people:${query}:${token}`}
      ref={suggestions}
      actor={suggestionActor}
      query={query!}
      id={id}
      below={recipient}
      placement={suggestionPlacement}
      onActiveChange={setActiveId}
      onDismiss={() => setDismissed(token)}
      onSelect={actor => applyReplacement(recipient ? { text: actor.handle, caret: actor.handle.length } : insertSocialMention(text, mentionRange!, actor.handle))}
    /> : null}
    {visible && kind === "cashtag" ? <SocialCashtagSuggestions
      key={`cashtag:${query}:${token}`}
      ref={suggestions}
      query={query!}
      id={id}
      onActiveChange={setActiveId}
      onDismiss={() => setDismissed(token)}
      onSelect={symbol => applyReplacement(insertSocialCashtag(text, cashtagRange!, symbol.ticker))}
    /> : null}
  </div>;
});
