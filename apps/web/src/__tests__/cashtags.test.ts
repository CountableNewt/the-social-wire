import { describe, expect, it } from "bun:test";
import { cashtagFromTag, cashtagRanges, displayTicker, marketTicker, postCashtags } from "@/lib/cashtags";

describe("cashtag detection", () => {
  it("finds every prose occurrence with UTF-16 offsets", () => {
    const text = "🚀 $nvda then $AAPL, and $NVDA again";
    const ranges = cashtagRanges(text);
    expect(ranges.map(range => range.ticker)).toEqual(["NVDA", "AAPL", "NVDA"]);
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe("$nvda");
  });

  it("ignores prices, words, links, mentions, emails and code", () => {
    const text = "Paid $5 for US$AAPL at https://x.com/$TSLA cc @$MSFT a$GOOG `$AMZN`\n```\n$META\n```\n$$NFLX";
    expect(cashtagRanges(text)).toEqual([]);
  });

  it("skips ranges already covered by native facets", () => {
    const text = "Watching $AMD";
    expect(cashtagRanges(text, [[9, 13]])).toEqual([]);
  });

  it("normalizes share classes to the AppView symbol form", () => {
    expect(cashtagRanges("Long $BRK.B.").map(range => range.ticker)).toEqual(["BRK-B"]);
    expect(marketTicker("$brk.b")).toBe("BRK-B");
    expect(marketTicker("TOOLONGSYMBOL")).toBeNull();
    expect(displayTicker("BRK-B")).toBe("BRK.B");
  });

  it("reads native cashtag tag facets but not hashtags", () => {
    expect(cashtagFromTag("$TSLA")).toBe("TSLA");
    expect(cashtagFromTag("TSLA")).toBeNull();
  });

  it("returns post tickers in order without duplicates", () => {
    expect(postCashtags("$MSFT beats $aapl; $MSFT up")).toEqual(["MSFT", "AAPL"]);
  });
});
