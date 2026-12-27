"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { usePDSClient } from "@/hooks/usePDSClient";
import { accountPreferencesQueryKey, useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { ARTICLE_LABEL_NAMES, articleLabelVisibility, type ArticleLabel, type ArticleLabelVisibility } from "@/lib/articleModeration";
import { toast } from "@/lib/toast";

const SAVE_TOAST = "article-moderation";

export function ArticleModerationSettingsSection() {
  const { session, getOAuthSession } = useAuth();
  const pds = usePDSClient();
  const account = useAccountPreferences();
  const cache = useQueryClient();
  const did = session?.did;
  const mutation = useMutation({
    mutationFn: async ({ label, visibility }: { label: ArticleLabel; visibility: ArticleLabelVisibility }) => {
      const oauth = getOAuthSession();
      if (!pds || !did || oauth?.did !== did) throw new Error("Sign in to update content preferences.");
      const current = await pds.getPreferences();
      if (getOAuthSession() !== oauth) throw new Error("Your account changed. Reload Settings.");
      const saved = await pds.upsertPreferences({ articleLabelPreferences: { ...current?.value.articleLabelPreferences, [label]: visibility } }, current);
      if (getOAuthSession() === oauth) cache.setQueryData(accountPreferencesQueryKey(did), saved);
    },
  });
  const save = (label: ArticleLabel, visibility: ArticleLabelVisibility) => {
    toast.close(SAVE_TOAST);
    mutation.mutate({ label, visibility }, {
      onError: () => toast.error("Could Not Save Content Preferences", { id: SAVE_TOAST, description: "Try again." }),
    });
  };
  return <section aria-labelledby="article-moderation-heading" className="border-t p-4 md:p-6">
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <h2 id="article-moderation-heading" className="text-sm font-bold">Article Content Warnings</h2>
      <p className="text-sm text-muted-foreground">Choose how publisher-labeled articles and saved links appear. Warn keeps content covered until you reveal it.</p>
      {account.isError ? <p role="alert" className="text-sm text-destructive">Could not load content preferences. Try again.</p> : null}
      {(Object.keys(ARTICLE_LABEL_NAMES) as ArticleLabel[]).map(label => <fieldset key={label} disabled={!did || account.isPending || account.isError || mutation.isPending} className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">{ARTICLE_LABEL_NAMES[label]}</legend>
        <div className="flex flex-wrap gap-2">{(["show", "warn", "hide"] as const).map(visibility => <Button key={visibility} size="sm" variant={articleLabelVisibility(label, account.data?.value.articleLabelPreferences) === visibility ? "selected" : "outline"} aria-pressed={articleLabelVisibility(label, account.data?.value.articleLabelPreferences) === visibility} onClick={() => save(label, visibility)}>{visibility === "show" ? "Show" : visibility === "warn" ? "Warn" : "Hide"}</Button>)}</div>
      </fieldset>)}
    </div>
  </section>;
}
