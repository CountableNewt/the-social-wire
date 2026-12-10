import { displayTicker } from "./cashtags";

export type CashtagRange = { start: number; end: number; query: string };

/**
 * Matches a `$TICKER` token at the caret when typing at least one letter after `$`
 * (avoiding false triggers on currency values like `$50`, URLs, or mentions).
 */
export function socialCashtagAtCaret(text: string, caret: number): CashtagRange | undefined {
  const prefix = text.slice(0, caret);
  const match = /(?:^|[\s(["“'])\$([A-Za-z][A-Za-z0-9.]{0,15})$/.exec(prefix);
  if (!match) return undefined;
  const start = caret - match[1].length - 1;
  let end = caret;
  while (/[A-Za-z0-9.]/.test(text[end] ?? "") && end < text.length) end++;
  return { start, end, query: match[1] };
}

export function insertSocialCashtag(text: string, range: CashtagRange, ticker: string) {
  const formatted = `$${displayTicker(ticker)}${/^\s/.test(text.slice(range.end)) ? "" : " "}`;
  return { text: text.slice(0, range.start) + formatted + text.slice(range.end), caret: range.start + formatted.length };
}
