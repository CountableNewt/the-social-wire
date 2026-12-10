package market

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestSearchSymbolsCatalogRanking(t *testing.T) {
	now := openNow
	service := New(nil, config.Env{}, http.DefaultClient)
	service.now = func() time.Time { return now }

	exact := service.SearchSymbols(t.Context(), "$aapl", 5)
	if len(exact) == 0 || exact[0].Ticker != "AAPL" {
		t.Fatalf("expected AAPL first for $aapl, got %+v", exact)
	}

	shareClass := service.SearchSymbols(t.Context(), "BRK.B", 5)
	if len(shareClass) == 0 || shareClass[0].Ticker != "BRK-B" {
		t.Fatalf("expected BRK-B first for BRK.B, got %+v", shareClass)
	}

	prefix := service.SearchSymbols(t.Context(), "NV", 6)
	if len(prefix) == 0 || prefix[0].Ticker != "NVDA" {
		t.Fatalf("expected NVDA first for NV, got %+v", prefix)
	}

	etf := service.SearchSymbols(t.Context(), "SPY", 5)
	if len(etf) == 0 || etf[0].Ticker != "SPY" || etf[0].AssetType != "ETF" {
		t.Fatalf("expected SPY ETF first, got %+v", etf)
	}

	byName := service.SearchSymbols(t.Context(), "nvidia", 5)
	if len(byName) == 0 || byName[0].Ticker != "NVDA" {
		t.Fatalf("expected NVDA for name search nvidia, got %+v", byName)
	}

	popular := service.SearchSymbols(t.Context(), "", 4)
	if len(popular) != 4 {
		t.Fatalf("expected 4 default symbols for empty query, got %d", len(popular))
	}
}

func TestSearchSymbolsZeroQuotaAndWarmQuoteEnrichment(t *testing.T) {
	now := openNow
	fake := newFakeProvider()
	service := testService(t, fake, &now)

	// Warm AAPL in the local cache first.
	quotes := service.Quotes(t.Context(), []string{"AAPL"})
	if len(quotes) != 1 {
		t.Fatalf("expected warm AAPL quote, got %+v", quotes)
	}
	totalCalls := func() int {
		sum := 0
		for _, count := range fake.calls {
			sum += count
		}
		return sum
	}
	callsBefore := totalCalls()

	// Search must spend zero provider calls and attach the warm AAPL quote.
	matches := service.SearchSymbols(t.Context(), "AAPL", 5)
	if after := totalCalls(); after != callsBefore {
		t.Fatalf("SearchSymbols spent provider quota: calls %d -> %d", callsBefore, after)
	}
	if len(matches) == 0 || matches[0].Ticker != "AAPL" || matches[0].Quote == nil {
		t.Fatalf("expected warm quote attached to AAPL, got %+v", matches)
	}
}

func TestSearchSymbolsRouteAuthValidationAndOfflineCatalog(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// Works even without TIINGO_API_TOKEN or migrated market tables.
	service := New(db, config.Env{}, http.DefaultClient)

	if code := serve(t, service, "/xrpc/app.thesocialwire.market.searchSymbols?q=NV", false).Code; code != http.StatusUnauthorized {
		t.Fatalf("expected 401 signed out, got %d", code)
	}
	for _, bad := range []string{
		"/xrpc/app.thesocialwire.market.searchSymbols?limit=0",
		"/xrpc/app.thesocialwire.market.searchSymbols?limit=16",
		"/xrpc/app.thesocialwire.market.searchSymbols?limit=abc",
		"/xrpc/app.thesocialwire.market.searchSymbols?q=" + strings.Repeat("A", 65),
	} {
		if code := serve(t, service, bad, true).Code; code != http.StatusBadRequest {
			t.Fatalf("expected 400 for %s, got %d", bad, code)
		}
	}

	res := serve(t, service, "/xrpc/app.thesocialwire.market.searchSymbols?q=NV&limit=3", true)
	if res.Code != http.StatusOK || res.Header().Get("Cache-Control") != "private, max-age=300" {
		t.Fatalf("unexpected response %d %v %s", res.Code, res.Header(), res.Body)
	}
	var payload struct {
		Symbols []SymbolMatch `json:"symbols"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil || len(payload.Symbols) != 3 || payload.Symbols[0].Ticker != "NVDA" {
		t.Fatalf("unexpected symbols payload: %v %+v", err, payload)
	}
}
