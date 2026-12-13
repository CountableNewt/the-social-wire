import { RichText } from "@atproto/api";
import { cashtagRanges } from "@/lib/cashtags";
import { compilePostText } from "@/lib/composePostText";

/** Keep draft handles visible before resolution, without changing published facets. */
export function editorFacetRanges(text: string) {
  const compiled = compilePostText(text);
  const draft = new RichText({ text: compiled.detectionText });
  draft.detectFacetsWithoutResolution();
  const rich = new RichText({ text, facets: [...compiled.explicitLinkFacets, ...(draft.facets ?? [])]
    .sort((a, b) => a.index.byteStart - b.index.byteStart) });
  const ranges: [number, number][] = [];
  let start = 0;
  for (const segment of rich.segments()) {
    const end = start + segment.text.length;
    if (segment.facet) ranges.push([start, end]);
    start = end;
  }
  for (const range of cashtagRanges(text, ranges)) ranges.push([range.start, range.end]);
  return ranges.sort(([a], [b]) => a - b);
}
