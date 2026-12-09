import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";

/** Below `lg` the metadata panel floats over the article's trailing edge; from `lg` it docks beside it. */
export const articleMetadataPanelClasses = `${floatingGlassClasses} absolute inset-y-0 right-0 z-30 m-3 flex w-[min(20rem,calc(100%-1.5rem))] min-h-0 flex-col p-4 shadow-2xl lg:relative lg:inset-auto lg:z-auto lg:m-4 lg:w-[var(--article-metadata-width)] lg:max-w-[40%] lg:shrink-0 lg:shadow-none`;

/** Narrow viewports open articles with the floating metadata panel collapsed so it does not cover the editor. */
export function articleMetadataInitiallyVisible() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return !window.matchMedia("(max-width: 63.999rem)").matches;
}
