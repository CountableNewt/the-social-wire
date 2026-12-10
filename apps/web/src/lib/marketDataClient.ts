import type { OAuthSession } from "@atproto/oauth-client-browser";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import { socialWireXrpc } from "@/lib/socialWireXrpc";

export const MARKET_RANGES = ["1D", "1W", "1M", "3M", "1Y", "5Y"] as const;
export type MarketRange = typeof MARKET_RANGES[number];
/** Matches the AppView's `MaxQuoteTickers`. */
export const MAX_QUOTE_TICKERS = 10;

/** `app.thesocialwire.market.defs#quote`, with decimal strings parsed. */
export interface MarketQuote {
  ticker: string;
  name?: string;
  exchange?: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  asOf: string;
  marketOpen: boolean;
  stale: boolean;
}

export interface MarketBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketChart {
  ticker: string;
  name?: string;
  exchange?: string;
  range: MarketRange;
  bars: MarketBar[];
  yearHigh?: number;
  yearLow?: number;
  quote?: MarketQuote;
  stale: boolean;
}

/** `app.thesocialwire.market.defs#symbolMatch` */
export interface MarketSymbolMatch {
  ticker: string;
  name: string;
  exchange?: string;
  assetType?: string;
  quote?: MarketQuote;
}

/** Market data is not configured, initialized or reachable; callers degrade to plain links. */
export class MarketDataUnavailableError extends Error {
  constructor() {
    super("Market data is temporarily unavailable.");
    this.name = "MarketDataUnavailableError";
  }
}

function decimal(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
}

export function parseMarketQuote(value: unknown): MarketQuote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const ticker = text(row.ticker, 8);
  const price = decimal(row.price), previousClose = decimal(row.previousClose);
  const change = decimal(row.change), changePercent = decimal(row.changePercent);
  if (!ticker || price === undefined || previousClose === undefined || change === undefined || changePercent === undefined ||
      typeof row.asOf !== "string" || Number.isNaN(Date.parse(row.asOf))) return null;
  const name = text(row.name, 1200), exchange = text(row.exchange, 32);
  return {
    ticker, price, previousClose, change, changePercent, asOf: row.asOf,
    marketOpen: row.marketOpen === true, stale: row.stale === true,
    ...(name ? { name } : {}), ...(exchange ? { exchange } : {}),
  };
}

function isValidBarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function parseMarketBar(value: unknown): MarketBar | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const open = decimal(row.open), high = decimal(row.high), low = decimal(row.low), close = decimal(row.close);
  if (!isValidBarDate(row.date) || open === undefined || high === undefined ||
      low === undefined || close === undefined || typeof row.volume !== "number" || !Number.isSafeInteger(row.volume)) return null;
  return { date: row.date, open, high, low, close, volume: row.volume };
}

export function parseMarketChart(value: unknown): MarketChart | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const ticker = text(row.ticker, 8);
  if (!ticker || !MARKET_RANGES.includes(row.range as MarketRange) || !Array.isArray(row.bars)) return null;
  const bars = row.bars.map(parseMarketBar).filter((bar): bar is MarketBar => !!bar);
  const name = text(row.name, 1200), exchange = text(row.exchange, 32);
  const quote = parseMarketQuote(row.quote), yearHigh = decimal(row.yearHigh), yearLow = decimal(row.yearLow);
  return {
    ticker, range: row.range as MarketRange, bars, stale: row.stale === true,
    ...(name ? { name } : {}), ...(exchange ? { exchange } : {}), ...(quote ? { quote } : {}),
    ...(yearHigh !== undefined ? { yearHigh } : {}), ...(yearLow !== undefined ? { yearLow } : {}),
  };
}

/** Quotes for up to MAX_QUOTE_TICKERS server tickers; unknown symbols are absent. */
export async function fetchMarketQuotes(session: OAuthSession, tickers: readonly string[], signal?: AbortSignal): Promise<MarketQuote[]> {
  const query = new URLSearchParams();
  for (const ticker of tickers.slice(0, MAX_QUOTE_TICKERS)) query.append("tickers", ticker);
  const response = await gatewayFetch(session, `${socialWireXrpc.getMarketQuotes}?${query}`, { signal });
  if (response.status === 503) throw new MarketDataUnavailableError();
  if (!response.ok) throw new Error("Quotes are temporarily unavailable.");
  const body = await response.json() as { quotes?: unknown };
  return Array.isArray(body.quotes) ? body.quotes.map(parseMarketQuote).filter((quote): quote is MarketQuote => !!quote) : [];
}

/** Daily bars for one ticker, or null when the symbol has no listing. */
export async function fetchMarketChart(session: OAuthSession, ticker: string, range: MarketRange, signal?: AbortSignal): Promise<MarketChart | null> {
  const response = await gatewayFetch(session, `${socialWireXrpc.getMarketChart}?${new URLSearchParams({ ticker, range })}`, { signal });
  if (response.status === 404) return null;
  if (response.status === 503) throw new MarketDataUnavailableError();
  if (!response.ok) throw new Error("Chart is temporarily unavailable.");
  const chart = parseMarketChart(await response.json());
  if (!chart) throw new Error("Invalid chart data.");
  return chart;
}

export function parseMarketSymbolMatch(value: unknown): MarketSymbolMatch | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const ticker = text(row.ticker, 8);
  const name = text(row.name, 1200);
  if (!ticker || !name) return null;
  const exchange = text(row.exchange, 32);
  const assetType = text(row.assetType, 32);
  const quote = parseMarketQuote(row.quote);
  return {
    ticker,
    name,
    ...(exchange ? { exchange } : {}),
    ...(assetType ? { assetType } : {}),
    ...(quote ? { quote } : {}),
  };
}

/** Search active US stocks and ETFs from the AppView catalog (0 Tiingo quota). */
export async function searchMarketSymbols(
  session: OAuthSession,
  query: string,
  limit = 6,
  signal?: AbortSignal,
): Promise<MarketSymbolMatch[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) params.set("q", query.trim());
  const response = await gatewayFetch(session, `${socialWireXrpc.searchMarketSymbols}?${params}`, { signal });
  if (!response.ok) throw new Error("Symbols could not be loaded.");
  const body = await response.json() as { symbols?: unknown };
  return Array.isArray(body.symbols)
    ? body.symbols.map(parseMarketSymbolMatch).filter((item): item is MarketSymbolMatch => !!item)
    : [];
}
