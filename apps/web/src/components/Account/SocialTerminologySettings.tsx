"use client";

import { selectedOptionClassName } from "@/components/ui/button";
import { useId } from "react";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { terminologyChoices, type SocialTerminology } from "@/lib/socialTerminology";

export function SocialTerminologySettings() {
  const prefix = useId();
  const terms = useSocialTerminology();
  return <section id="social-terminology" className="rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
    <h2 className="text-sm font-bold">Social Terminology</h2>
    <p className="mt-1 text-sm text-muted-foreground">Choose the words you see in Social. Your writing stays the same.</p>
    {(Object.keys(terminologyChoices) as (keyof SocialTerminology)[]).map(key => (
      <fieldset key={key} className="mt-4 min-w-0">
        <legend className="mb-2 text-sm font-medium">{terminologyChoices[key][0]}s</legend>
        <div className="flex flex-wrap gap-2">
          {terminologyChoices[key].map(term => (
            <label key={term} className={`relative flex min-h-10 flex-1 cursor-pointer items-center justify-center border px-3 text-sm font-medium has-focus-visible:outline-2 has-focus-visible:outline-ring ${terms[key] === term ? selectedOptionClassName : "rounded-xl hover:bg-muted"}`}>
              <input className="sr-only" type="radio" name={`${prefix}-${key}`} checked={terms[key] === term} onChange={() => terms.update({ [key]: term })} />
              {term}s
            </label>
          ))}
        </div>
      </fieldset>
    ))}
    <p className="mt-4 text-sm text-muted-foreground" aria-live="polite">
      1 {terms.post} · 2 {terms.followers} · 3 {terms.mutuals}
    </p>
    {terms.pending ? <p role="status" className="mt-2 text-xs text-muted-foreground">Changes are pending on this device until your personal Space is available.</p> : null}
  </section>;
}
