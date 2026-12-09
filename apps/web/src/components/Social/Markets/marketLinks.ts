import { displayTicker } from "@/lib/cashtags";

/** Full charting tools stay one click away for people who want them. */
export const tradingViewUrl = (ticker: string) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(displayTicker(ticker))}`;

/** Bluesky search for posts mentioning the cashtag. */
export const cashtagSearchUrl = (ticker: string) => `https://bsky.app/search?q=${encodeURIComponent(`$${displayTicker(ticker)}`)}`;
