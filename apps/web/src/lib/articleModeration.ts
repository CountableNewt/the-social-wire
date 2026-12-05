import { normalizeArticleContentLabels } from "./articleContentLabels";

export type ArticleLabel = "sexual" | "ai-generated";
export type ArticleLabelVisibility = "show" | "warn" | "hide";
export type ArticleLabelPreferences = Partial<Record<ArticleLabel, ArticleLabelVisibility>>;
export const ARTICLE_LABEL_NAMES: Record<ArticleLabel, string> = { sexual: "Sexual Content", "ai-generated": "Made With AI" };

export function articleLabelVisibility(label: ArticleLabel, preferences?: ArticleLabelPreferences): ArticleLabelVisibility {
  const value = preferences?.[label];
  return value === "show" || value === "warn" || value === "hide" ? value : label === "sexual" ? "warn" : "show";
}

export function articleModeration(labels: unknown, preferences?: ArticleLabelPreferences): ArticleLabelVisibility {
  const values = (normalizeArticleContentLabels(labels) ?? []).map(label => articleLabelVisibility(label as ArticleLabel, preferences));
  return values.includes("hide") ? "hide" : values.includes("warn") ? "warn" : "show";
}
