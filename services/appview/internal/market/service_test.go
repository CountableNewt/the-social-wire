package market

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

type fakeProvider struct {
	calls        map[string]int
	meta         map[string]symbolMetadata
	quotes       map[string]liveQuote
	bars         map[string][]Bar
	intradayBars map[string][]Bar
	failing      bool
}

func newFakeProvider() *fakeProvider {
	return &fakeProvider{
		calls:  map[string]int{},
		meta:   map[string]symbolMetadata{"AAPL": {Name: "Apple Inc", Exchange: "NASDAQ"}, "OTCX": {Name: "Over The Counter", Exchange: "OTC"}},
		quotes: map[string]liveQuote{"AAPL": {Price: 110, PreviousClose: 100, AsOf: time.Date(2026, 12, 9, 15, 0, 0, 0, time.UTC)}},
		bars: map[string][]Bar{
			"AAPL": {{Date: "2025-11-03", Close: 60, High: 61, Low: 59}, {Date: "2026-11-09", Close: 90, High: 95, Low: 85}, {Date: "2026-12-08", Close: 100, High: 120, Low: 98}},
			"OTCX": {{Date: "2026-12-07", Close: 4, High: 4, Low: 4}, {Date: "2026-12-08", Close: 5, High: 5, Low: 5}},
		},
		intradayBars: map[string][]Bar{
			"AAPL": {
				// Outside 1W cutoff (> 7 days before 2026-12-09).
				{Date: "2026-12-01T14:30:00Z", Open: 95, High: 96, Low: 94, Close: 95.5, Volume: 100},
				// Prior trading day in the 1W window (two bars in the 14:00 UTC / 9:00 ET hour).
				{Date: "2026-12-08T14:30:00Z", Open: 99, High: 101, Low: 98.5, Close: 100, Volume: 200},
				{Date: "2026-12-08T14:45:00Z", Open: 100, High: 102, Low: 99.5, Close: 101.5, Volume: 300},
				// Latest session (2026-12-09): two bars in 14:00 UTC hour, one in 15:00 UTC hour.
				{Date: "2026-12-09T14:30:00Z", Open: 105, High: 107, Low: 104, Close: 106, Volume: 400},
				{Date: "2026-12-09T14:45:00Z", Open: 106, High: 109, Low: 105.5, Close: 108, Volume: 500},
				{Date: "2026-12-09T15:00:00Z", Open: 108, High: 111, Low: 107.5, Close: 110, Volume: 600},
			},
		},
	}
}

func (f *fakeProvider) metadata(_ context.Context, ticker string) (symbolMetadata, error) {
	f.calls["meta:"+ticker]++
	if f.failing {
		return symbolMetadata{}, errors.New("offline")
	}
	meta, ok := f.meta[ticker]
	if !ok {
		return symbolMetadata{}, errUnknownSymbol
	}
	return meta, nil
}

func (f *fakeProvider) quote(_ context.Context, ticker string) (liveQuote, error) {
	f.calls["quote:"+ticker]++
	if f.failing {
		return liveQuote{}, errors.New("offline")
	}
	quote, ok := f.quotes[ticker]
	if !ok {
		return liveQuote{}, errUnknownSymbol
	}
	return quote, nil
}

func (f *fakeProvider) history(_ context.Context, ticker string, _ time.Time) ([]Bar, error) {
	f.calls["history:"+ticker]++
	if f.failing {
		return nil, errors.New("offline")
	}
	return f.bars[ticker], nil
}

func (f *fakeProvider) intraday(_ context.Context, ticker string, _ time.Time, freq string) ([]Bar, error) {
	f.calls["intraday:"+ticker+":"+freq]++
	if f.failing {
		return nil, errors.New("offline")
	}
	bars, ok := f.intradayBars[ticker]
	if !ok {
		return nil, errUnknownSymbol
	}
	return bars, nil
}

// Wednesday 2026-12-09 10:00 New York, during the regular session.
var openNow = time.Date(2026, 12, 9, 15, 0, 0, 0, time.UTC)

func testService(t *testing.T, provider *fakeProvider, now *time.Time) *Service {
	t.Helper()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	return &Service{store: store{db: db}, provider: provider, limits: starterLimits, now: func() time.Time { return *now }}
}

func TestQuotesCacheBetweenRequests(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	for range 3 {
		quotes := service.Quotes(t.Context(), []string{"AAPL"})
		if len(quotes) != 1 || quotes[0].ChangePercent != 10 || quotes[0].Change != 10 || quotes[0].Name != "Apple Inc" || !quotes[0].MarketOpen || quotes[0].Stale {
			t.Fatalf("unexpected quote %+v", quotes)
		}
	}
	if provider.calls["meta:AAPL"] != 1 || provider.calls["quote:AAPL"] != 1 {
		t.Fatalf("expected one provider call each, got %v", provider.calls)
	}
	now = now.Add(16 * time.Minute)
	service.Quotes(t.Context(), []string{"AAPL"})
	if provider.calls["quote:AAPL"] != 2 || provider.calls["meta:AAPL"] != 1 {
		t.Fatalf("expected an open-market refresh only for the quote, got %v", provider.calls)
	}
}

func TestUnknownSymbolsAreNegativelyCached(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	for range 2 {
		if quotes := service.Quotes(t.Context(), []string{"WIDGET"}); len(quotes) != 0 {
			t.Fatalf("unknown symbol returned %+v", quotes)
		}
	}
	if _, err := service.Chart(t.Context(), "WIDGET", "1M"); !errors.Is(err, errUnknownSymbol) {
		t.Fatalf("chart error = %v", err)
	}
	if provider.calls["meta:WIDGET"] != 1 {
		t.Fatalf("expected one metadata lookup, got %v", provider.calls)
	}
}

func TestBudgetExhaustionServesStaleQuotes(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	service.limits = limits{hourly: 2, daily: 10, monthlySymbols: 10}
	if quotes := service.Quotes(t.Context(), []string{"AAPL"}); len(quotes) != 1 {
		t.Fatal("first quote failed")
	}
	now = now.Add(20 * time.Minute)
	provider.quotes["AAPL"] = liveQuote{Price: 200, PreviousClose: 100, AsOf: now}
	quotes := service.Quotes(t.Context(), []string{"AAPL"})
	if len(quotes) != 1 || !quotes[0].Stale || quotes[0].Price != 110 {
		t.Fatalf("expected stale cached quote, got %+v", quotes)
	}
	if provider.calls["quote:AAPL"] != 1 {
		t.Fatalf("budget allowed an extra request: %v", provider.calls)
	}
	if quotes := service.Quotes(t.Context(), []string{"OTCX"}); len(quotes) != 0 {
		t.Fatalf("uncached symbol should be unavailable without budget, got %+v", quotes)
	}
}

func TestMonthlySymbolBudgetAllowsKnownSymbols(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	service.limits = limits{hourly: 100, daily: 100, monthlySymbols: 1}
	if len(service.Quotes(t.Context(), []string{"AAPL"})) != 1 {
		t.Fatal("first symbol refused")
	}
	if len(service.Quotes(t.Context(), []string{"OTCX"})) != 0 {
		t.Fatal("second symbol exceeded the monthly symbol cap")
	}
	now = now.Add(time.Hour)
	if quotes := service.Quotes(t.Context(), []string{"AAPL"}); len(quotes) != 1 || quotes[0].Stale {
		t.Fatalf("already-counted symbol should refresh, got %+v", quotes)
	}
}

func TestQuoteFallsBackToDailyHistoryOffIEX(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	quotes := service.Quotes(t.Context(), []string{"OTCX"})
	if len(quotes) != 1 || quotes[0].Price != 5 || quotes[0].PreviousClose != 4 || quotes[0].ChangePercent != 25 {
		t.Fatalf("unexpected fallback quote %+v", quotes)
	}
}

func TestClosedMarketQuotesWaitForNextOpen(t *testing.T) {
	provider := newFakeProvider()
	now := time.Date(2026, 12, 12, 18, 0, 0, 0, time.UTC) // Saturday
	service := testService(t, provider, &now)
	service.Quotes(t.Context(), []string{"AAPL"})
	now = now.Add(36 * time.Hour) // Monday 01:00 New York
	quotes := service.Quotes(t.Context(), []string{"AAPL"})
	if provider.calls["quote:AAPL"] != 1 || len(quotes) != 1 || quotes[0].MarketOpen {
		t.Fatalf("closed-market quote refreshed early: %v %+v", provider.calls, quotes)
	}
}

func TestChartSlicesRangesAndReportsYearExtremes(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	chart, err := service.Chart(t.Context(), "AAPL", "1M")
	if err != nil {
		t.Fatal(err)
	}
	if len(chart.Bars) != 2 || chart.Bars[0].Date != "2026-11-09" || chart.YearHigh != 120 || chart.YearLow != 85 || chart.Quote == nil || chart.Stale {
		t.Fatalf("unexpected chart %+v", chart)
	}
	five, err := service.Chart(t.Context(), "AAPL", "5Y")
	if err != nil || len(five.Bars) != 3 {
		t.Fatalf("5Y chart = %+v, %v", five, err)
	}
	if provider.calls["history:AAPL"] != 1 {
		t.Fatalf("history fetched %d times", provider.calls["history:AAPL"])
	}
}

func TestChartServesStaleHistoryWhenProviderFails(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	if _, err := service.Chart(t.Context(), "AAPL", "1Y"); err != nil {
		t.Fatal(err)
	}
	now = now.Add(48 * time.Hour)
	provider.failing = true
	chart, err := service.Chart(t.Context(), "AAPL", "1Y")
	if err != nil || !chart.Stale || len(chart.Bars) == 0 {
		t.Fatalf("expected stale chart, got %+v, %v", chart, err)
	}
}

func TestIntradayDayAndHourlyWeekShareOneCacheEntry(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	// Warm daily cache first to verify 52-week extremes attach without extra calls.
	if _, err := service.Chart(t.Context(), "AAPL", "1M"); err != nil {
		t.Fatal(err)
	}
	day, err := service.Chart(t.Context(), "AAPL", "1D")
	if err != nil {
		t.Fatal(err)
	}
	if len(day.Bars) != 3 || day.Bars[0].Date != "2026-12-09T14:30:00Z" || day.Bars[2].Close != 110 || day.YearHigh != 120 || day.YearLow != 85 {
		t.Fatalf("unexpected 1D chart: %+v", day)
	}
	week, err := service.Chart(t.Context(), "AAPL", "1W")
	if err != nil {
		t.Fatal(err)
	}
	// 1W excludes 2026-12-01 (> 7d old) and rolls 5 bars into 3 hourly buckets.
	if len(week.Bars) != 3 {
		t.Fatalf("expected 3 hourly 1W bars, got %+v", week.Bars)
	}
	if week.Bars[0] != (Bar{Date: "2026-12-08T14:30:00Z", Open: 99, High: 102, Low: 98.5, Close: 101.5, Volume: 500}) {
		t.Fatalf("unexpected first hourly bar: %+v", week.Bars[0])
	}
	if week.Bars[1] != (Bar{Date: "2026-12-09T14:30:00Z", Open: 105, High: 109, Low: 104, Close: 108, Volume: 900}) {
		t.Fatalf("unexpected second hourly bar: %+v", week.Bars[1])
	}
	if week.Bars[2] != (Bar{Date: "2026-12-09T15:00:00Z", Open: 108, High: 111, Low: 107.5, Close: 110, Volume: 600}) {
		t.Fatalf("unexpected third hourly bar: %+v", week.Bars[2])
	}
	if provider.calls["intraday:AAPL:15min"] != 1 {
		t.Fatalf("expected 1D and 1W to share one intraday fetch, got %v", provider.calls)
	}
}

func TestOffIEXSymbolFallsBackToDailyOn1WAndEmptyOn1D(t *testing.T) {
	provider, now := newFakeProvider(), openNow
	service := testService(t, provider, &now)
	week, err := service.Chart(t.Context(), "OTCX", "1W")
	if err != nil || len(week.Bars) != 2 || week.Bars[0].Date != "2026-12-07" {
		t.Fatalf("expected daily fallback for off-IEX 1W, got %+v, %v", week, err)
	}
	day, err := service.Chart(t.Context(), "OTCX", "1D")
	if err != nil || len(day.Bars) != 0 {
		t.Fatalf("expected empty bars for off-IEX 1D, got %+v, %v", day, err)
	}
	// Cached empty intraday result must not spend another provider request.
	if provider.calls["intraday:OTCX:15min"] != 1 {
		t.Fatalf("expected single intraday attempt for OTCX, got %v", provider.calls)
	}
}

func TestEncodedBarsRoundTrip(t *testing.T) {
	bars := []Bar{{Date: "2026-12-08", Open: 1.23456, High: 2, Low: 1, Close: 1.5, Volume: 1_234_567}}
	raw, err := encodeBars(bars)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := decodeBars(raw)
	if err != nil || len(decoded) != 1 || decoded[0] != (Bar{Date: "2026-12-08", Open: 1.2346, High: 2, Low: 1, Close: 1.5, Volume: 1_234_567}) {
		t.Fatalf("decoded %+v, %v", decoded, err)
	}
}

func TestNormalizeTicker(t *testing.T) {
	for input, want := range map[string]string{"aapl": "AAPL", "$NVDA": "NVDA", "BRK.B": "BRK-B", " msft ": "MSFT"} {
		if got, ok := NormalizeTicker(input); !ok || got != want {
			t.Errorf("NormalizeTicker(%q) = %q, %v", input, got, ok)
		}
	}
	for _, input := range []string{"", "$", "1ABC", "TOOLONGSYM", "AB.CDE", "A..B", "B.", "AA-B", "Á"} {
		if got, ok := NormalizeTicker(input); ok {
			t.Errorf("NormalizeTicker(%q) accepted %q", input, got)
		}
	}
}

func TestSessionExpiry(t *testing.T) {
	friday := time.Date(2026, 12, 11, 21, 30, 0, 0, time.UTC) // 16:30 New York
	if sessionOpen(friday) {
		t.Fatal("after-hours treated as open")
	}
	if got := quoteExpiry(friday).In(newYork); got.Weekday() != time.Monday || got.Hour() != 9 || got.Minute() != 30 {
		t.Fatalf("quote expiry = %v", got)
	}
	if got := historyExpiry(friday).In(newYork); got.Weekday() != time.Friday || got.Hour() != 18 {
		t.Fatalf("history expiry = %v", got)
	}
	if got := quoteExpiry(openNow); !got.Equal(openNow.Add(quoteRefresh)) {
		t.Fatalf("open-market expiry = %v", got)
	}
}

func TestVerifySchemaRequiresUsableCache(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := VerifySchema(t.Context(), db); err == nil {
		t.Fatal("uninitialized cache verified")
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	if err := VerifySchema(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().ExecContext(t.Context(), "ALTER TABLE market_symbols RENAME COLUMN known TO incorrect"); err != nil {
		t.Fatal(err)
	}
	if err := VerifySchema(t.Context(), db); err == nil {
		t.Fatal("schema with incompatible columns verified")
	}
}
