/**
 * Cashtag display candidates in post prose, mirroring the native
 * `CashtagTickerDetector`. Candidates are lexical only: the AppView validates
 * listings, and unknown symbols simply receive no quote.
 */

export interface CashtagRange {
  start: number;
  end: number;
  ticker: string;
}

const CASHTAG = /(?<![\p{L}\p{M}\p{N}_@$])\$([A-Za-z][A-Za-z0-9]{0,14}(?:\.[A-Za-z]{1,2})?)(?![\p{L}\p{M}\p{N}_]|\.[A-Za-z0-9])/gu;
const LINK_OR_MENTION = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)[^\s<>]+|(?<![\p{L}\p{N}_])@[^\s<>]+/giu;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n[ \t]{0,3}\1[`~]*[ \t]*(?=\n|$)|$)|$)/gm;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

/** Server symbol form: upper case, share class with a hyphen (BRK.B → BRK-B). */
export function marketTicker(raw: string): string | null {
  const ticker = raw.trim().replace(/^\$/, "").toUpperCase();
  return /^[A-Z][A-Z0-9]{0,7}$|^[A-Z]{1,5}\.[A-Z]{1,2}$/.test(ticker) && ticker.length <= 8 ? ticker.replace(".", "-") : null;
}

/** The ticker a native `$`-prefixed tag facet names, if it is a cashtag. */
export function cashtagFromTag(tag: string): string | null {
  return tag.startsWith("$") ? marketTicker(tag) : null;
}

function rangesOf(pattern: RegExp, text: string): [number, number][] {
  return [...text.matchAll(pattern)].map(match => [match.index!, match.index! + match[0].length]);
}

/**
 * Cashtag occurrences outside links, mentions, code and the `occupied` facet
 * ranges (UTF-16 offsets). Every occurrence is returned so each can render.
 */
export function cashtagRanges(text: string, occupied: readonly [number, number][] = []): CashtagRange[] {
  if (!text.includes("$")) return [];
  const excluded = [...rangesOf(LINK_OR_MENTION, text), ...rangesOf(FENCE, text), ...rangesOf(INLINE_CODE, text), ...occupied];
  const ranges: CashtagRange[] = [];
  for (const match of text.matchAll(CASHTAG)) {
    const start = match.index!, end = start + match[0].length;
    const ticker = marketTicker(match[1]!);
    if (ticker && !excluded.some(([from, to]) => start < to && end > from)) ranges.push({ start, end, ticker });
  }
  return ranges;
}

/** Ordered, de-duplicated tickers from native cashtag facets plus unfaceted prose. */
export function postCashtags(text: string, facetTags: readonly { tag: string; start: number; end: number }[] = []): string[] {
  const tickers = [
    ...facetTags.flatMap(facet => {
      const ticker = cashtagFromTag(facet.tag);
      return ticker ? [{ start: facet.start, ticker }] : [];
    }),
    ...cashtagRanges(text, facetTags.map(facet => [facet.start, facet.end])),
  ].sort((a, b) => a.start - b.start).map(item => item.ticker);
  return [...new Set(tickers)];
}

/** Display form for a server ticker (BRK-B → BRK.B). */
export function displayTicker(ticker: string): string {
  return ticker.replace("-", ".");
}
