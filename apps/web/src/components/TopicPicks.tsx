"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPercent, formatPrice } from "@/components/Social/Markets/marketFormat";
import { useAuth } from "@/hooks/useAuth";
import { useMarketQuote } from "@/hooks/useMarketQuote";
import { displayTicker, marketTicker } from "@/lib/cashtags";
import { searchMarketSymbols } from "@/lib/marketDataClient";

type Props = { topic: "sports" | "finance"; onFilter: (value: string) => void };

function readPicks(key: string, finance: boolean): string[] {
  try {
    const values: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(values)) return [];
    return [...new Set<string>(values.filter(value =>
      typeof value === "string" && value.trim() && value.length <= 100 &&
      (!finance || marketTicker(displayTicker(value)) === value)))];
  } catch {
    return [];
  }
}

export function TopicPicks(props: Props) {
  const { session } = useAuth();
  if (!session) return null;
  const storageKey = `the-social-wire.topic-picks.v1.${session.did}.${props.topic}`;
  return <SavedPicks key={storageKey} storageKey={storageKey} {...props} />;
}

function SavedPicks({ topic, onFilter, storageKey }: Props & { storageKey: string }) {
  const finance = topic === "finance";
  const [picks, setPicks] = useState(() => readPicks(storageKey, finance));
  const [temporary, setTemporary] = useState(false);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [quoteTicker, setQuoteTicker] = useState("");
  const { session, getOAuthSession } = useAuth();
  const symbols = useQuery({
    queryKey: ["marketSymbolSearch", session?.did, search.toUpperCase()],
    enabled: finance && !!search,
    staleTime: 300_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== session?.did) throw new Error("Sign in again to search stocks.");
      return searchMarketSymbols(oauth, search, 6, signal);
    },
  });

  function save(next: string[]) {
    setPicks(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }

  function add(value: string) {
    const existing = picks.find(pick => pick.toLowerCase() === value.toLowerCase());
    if (!existing) save([...picks, value]);
    setText("");
    setSearch("");
    onFilter(finance ? displayTicker(value) : existing ?? value);
  }

  return <section aria-label={finance ? "Watchlist" : "My Teams"} className="space-y-2 rounded-2xl border bg-card/60 p-3">
    <h2 className="text-sm font-semibold">{finance ? "Watchlist" : "My Teams"}</h2>
    <form className="flex gap-2" onSubmit={event => {
      event.preventDefault();
      const value = text.trim();
      if (!value) return;
      if (!finance) add(value);
      else if (search === value) void symbols.refetch();
      else setSearch(value);
    }}>
      <Input aria-label={finance ? "Stock or ETF" : "Team Name"} placeholder={finance ? "Company or ticker" : "Team name, any sport"}
        maxLength={100} value={text} onChange={event => { setText(event.target.value); setSearch(""); }} />
      <Button type="submit" variant="secondary" disabled={!text.trim() || (!!search && symbols.isFetching)}>
        {finance ? "Search" : "Add Team"}
      </Button>
    </form>
    {search && (symbols.isPending ? <p role="status">Searching…</p>
      : symbols.isError ? <p role="alert">Stock search is unavailable. Try again later.</p>
      : !symbols.data.length ? <p role="status">No matching stocks or ETFs.</p>
      : <ul>{symbols.data.map(symbol => <li key={symbol.ticker}>
          <button type="button" onClick={() => add(symbol.ticker)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted">
            <strong>{displayTicker(symbol.ticker)}</strong><span className="truncate">{symbol.name}</span>
            <span className="ml-auto text-xs">{picks.includes(symbol.ticker) ? "Filter" : "Add"}</span>
          </button>
        </li>)}</ul>)}
    {!!picks.length && <ul className="flex flex-wrap gap-2">{picks.map(pick => {
      const label = finance ? displayTicker(pick) : pick;
      return <li key={pick} className="flex max-w-full items-center rounded-full border bg-card">
        <button type="button" className="truncate rounded-full px-3 py-1.5 text-sm font-medium hover:bg-muted"
          onClick={() => onFilter(label)}>{label}</button>
        {finance && <button type="button" className="rounded-full px-2 py-1.5 text-xs text-primary hover:bg-muted"
          aria-label={`Quote for ${label}`} aria-pressed={quoteTicker === pick}
          onClick={() => setQuoteTicker(quoteTicker === pick ? "" : pick)}>Quote</button>}
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={() => {
          save(picks.filter(item => item !== pick));
          if (quoteTicker === pick) setQuoteTicker("");
          onFilter("");
        }}><X aria-hidden /></Button>
      </li>;
    })}</ul>}
    {quoteTicker && <StockQuote key={quoteTicker} ticker={quoteTicker} />}
    {temporary && <p role="status" className="text-xs">Browser storage is unavailable. Changes will be lost when you leave.</p>}
  </section>;
}

function StockQuote({ ticker }: { ticker: string }) {
  const result = useMarketQuote(ticker);
  const quote = result.data;
  return <p role="status" className="text-sm tabular-nums">
    {result.isPending ? "Loading quote…" : result.isError || !quote ? "Quote unavailable." : <>
      <strong>{displayTicker(ticker)} {formatPrice(quote.price)}</strong> {formatPercent(quote.changePercent)}
      <span className="block text-xs text-muted-foreground">Tiingo · As of <time dateTime={quote.asOf}>{new Date(quote.asOf).toLocaleString()}</time>
        {quote.stale && " · Delayed"}{!quote.marketOpen && " · Market Closed"}</span>
    </>}
  </p>;
}
