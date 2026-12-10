// Package market serves cached public US equity prices for cashtags.
package market

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// MaxQuoteTickers bounds one getQuotes call; clients batch larger sets.
const MaxQuoteTickers = 10

// New builds the service; without TIINGO_API_TOKEN every route reports unavailable.
func New(db *sqlitedb.DB, env config.Env, client *http.Client) *Service {
	service := &Service{store: store{db: db}, limits: starterLimits, now: time.Now}
	if token := env.String("TIINGO_API_TOKEN"); token != "" && db != nil {
		service.provider = &tiingo{client: client, baseURL: tiingoBaseURL, token: token}
	}
	return service
}

// Register mounts the market queries on the authenticated route group.
func Register(group *httpx.Group, service *Service) {
	group.Get("/xrpc/app.thesocialwire.market.getQuotes", service.handleQuotes)
	group.Get("/xrpc/app.thesocialwire.market.getChart", service.handleChart)
	group.Get("/xrpc/app.thesocialwire.market.searchSymbols", service.handleSearchSymbols)
}

func (s *Service) handleQuotes(w http.ResponseWriter, r *http.Request) error {
	if reqctx.ViewerDID(r.Context()) == "" {
		return httpx.ErrUnauthorized
	}
	raw := httpx.QueryAll(r, "tickers", true)
	if len(raw) == 0 || len(raw) > MaxQuoteTickers {
		return httpx.Named(http.StatusBadRequest, "InvalidRequest", "Provide between 1 and 10 tickers.")
	}
	seen := make(map[string]bool, len(raw))
	tickers := make([]string, 0, len(raw))
	for _, value := range raw {
		if ticker, ok := NormalizeTicker(value); ok && !seen[ticker] {
			seen[ticker] = true
			tickers = append(tickers, ticker)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if !s.available(ctx) {
		return unavailable()
	}
	w.Header().Set("Cache-Control", "private, max-age=60")
	return httpx.OK(w, map[string]any{"quotes": s.Quotes(ctx, tickers)})
}

func (s *Service) handleChart(w http.ResponseWriter, r *http.Request) error {
	if reqctx.ViewerDID(r.Context()) == "" {
		return httpx.ErrUnauthorized
	}
	ticker, ok := NormalizeTicker(httpx.Query(r, "ticker"))
	rangeName := httpx.Query(r, "range")
	if rangeName == "" {
		rangeName = "1M"
	}
	if _, supported := Ranges[rangeName]; !ok || !supported {
		return httpx.Named(http.StatusBadRequest, "InvalidRequest", "Provide a ticker and a range of 1D, 1W, 1M, 3M, 1Y or 5Y.")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if !s.available(ctx) {
		return unavailable()
	}
	chart, err := s.Chart(ctx, ticker, rangeName)
	switch {
	case errors.Is(err, errUnknownSymbol):
		return httpx.Named(http.StatusNotFound, "NotFound", "No market data for this symbol.")
	case err != nil:
		return unavailable()
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	return httpx.OK(w, chart)
}

func (s *Service) handleSearchSymbols(w http.ResponseWriter, r *http.Request) error {
	if reqctx.ViewerDID(r.Context()) == "" {
		return httpx.ErrUnauthorized
	}
	query := httpx.Query(r, "q")
	if len(query) > MaxSearchQueryLength {
		return httpx.Named(http.StatusBadRequest, "InvalidRequest", "Search query is too long.")
	}
	limit := DefaultSearchLimit
	if rawLimit := httpx.Query(r, "limit"); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > MaxSearchLimit {
			return httpx.Named(http.StatusBadRequest, "InvalidRequest", "Limit must be between 1 and 15.")
		}
		limit = parsed
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	w.Header().Set("Cache-Control", "private, max-age=300")
	return httpx.OK(w, map[string]any{"symbols": s.SearchSymbols(ctx, query, limit)})
}

func unavailable() error {
	failure := httpx.Named(http.StatusServiceUnavailable, "UpstreamUnavailable", "Market data is temporarily unavailable.")
	failure.Headers = http.Header{"Cache-Control": {"no-store"}, "Retry-After": {"300"}}
	return failure
}
