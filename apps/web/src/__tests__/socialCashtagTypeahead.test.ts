import { describe, expect, it } from "bun:test";
import { insertSocialCashtag, socialCashtagAtCaret } from "@/lib/socialCashtagTypeahead";

describe("socialCashtagTypeahead", () => {
  it("detects cashtag queries at the caret and ignores numeric currency values", () => {
    expect(socialCashtagAtCaret("Watching $nv", 12)).toEqual({ start: 9, end: 12, query: "nv" });
    expect(socialCashtagAtCaret("($BRK.B)", 7)).toEqual({ start: 1, end: 7, query: "BRK.B" });
    expect(socialCashtagAtCaret("Costs $50 today", 9)).toBeUndefined();
    expect(socialCashtagAtCaret("Just $", 6)).toBeUndefined();
    expect(socialCashtagAtCaret("foo$bar", 7)).toBeUndefined();
  });

  it("inserts formatted display tickers with a trailing space when needed", () => {
    const range = socialCashtagAtCaret("Watching $brk", 13)!;
    expect(insertSocialCashtag("Watching $brk", range, "BRK-B")).toEqual({
      text: "Watching $BRK.B ",
      caret: 16,
    });
    const mid = socialCashtagAtCaret("Buy $nv today", 7)!;
    expect(insertSocialCashtag("Buy $nv today", mid, "NVDA")).toEqual({
      text: "Buy $NVDA today",
      caret: 9,
    });
  });
});
