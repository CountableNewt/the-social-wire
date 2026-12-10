package market

import (
	"context"
	"errors"
	"math"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/sync/singleflight"
)

// errUnavailable means neither a cached value nor a budgeted provider request
// could answer; callers render it as a temporary failure.
var errUnavailable = errors.New("market data unavailable")

const (
	knownSymbolLifetime   = 30 * 24 * time.Hour
	unknownSymbolLifetime = 7 * 24 * time.Hour
	historyYears          = 5
)

// Ranges maps the public range names to their calendar windows.
var Ranges = map[string]func(time.Time) time.Time{
	"1D": func(t time.Time) time.Time { return t.AddDate(0, 0, -1) },
	"1W": func(t time.Time) time.Time { return t.AddDate(0, 0, -7) },
	"1M": func(t time.Time) time.Time { return t.AddDate(0, -1, 0) },
	"3M": func(t time.Time) time.Time { return t.AddDate(0, -3, 0) },
	"1Y": func(t time.Time) time.Time { return t.AddDate(-1, 0, 0) },
	"5Y": func(t time.Time) time.Time { return t.AddDate(-historyYears, 0, 0) },
}

type provider interface {
	metadata(context.Context, string) (symbolMetadata, error)
	quote(context.Context, string) (liveQuote, error)
	history(context.Context, string, time.Time) ([]Bar, error)
	intraday(context.Context, string, time.Time, string) ([]Bar, error)
}

// Quote is the public price summary for one ticker.
type Quote struct {
	Ticker        string  `json:"ticker"`
	Name          string  `json:"name,omitempty"`
	Exchange      string  `json:"exchange,omitempty"`
	Price         Decimal `json:"price"`
	PreviousClose Decimal `json:"previousClose"`
	Change        Decimal `json:"change"`
	ChangePercent Decimal `json:"changePercent"`
	AsOf          string  `json:"asOf"`
	MarketOpen    bool    `json:"marketOpen"`
	Stale         bool    `json:"stale"`
}

// Chart is a range of adjusted daily bars plus summary statistics.
type Chart struct {
	Ticker   string  `json:"ticker"`
	Name     string  `json:"name,omitempty"`
	Exchange string  `json:"exchange,omitempty"`
	Range    string  `json:"range"`
	Bars     []Bar   `json:"bars"`
	YearHigh Decimal `json:"yearHigh,omitempty"`
	YearLow  Decimal `json:"yearLow,omitempty"`
	Quote    *Quote  `json:"quote,omitempty"`
	Stale    bool    `json:"stale"`
}

// Service answers from the shared cache and spends provider budget only on misses.
type Service struct {
	store    store
	provider provider
	limits   limits
	now      func() time.Time
	flights  singleflight.Group
	ready    atomic.Bool
}

func (s *Service) available(ctx context.Context) bool {
	if s.provider == nil {
		return false
	}
	if s.ready.Load() {
		return true
	}
	ready, err := s.store.ready(ctx)
	if err == nil && ready {
		s.ready.Store(true)
	}
	return ready
}

// spend reserves budget then calls fetch; false means the budget refused it.
func (s *Service) spend(ctx context.Context, ticker string, fetch func() error) (bool, error) {
	allowed, err := s.store.reserve(ctx, ticker, s.now(), s.limits)
	if err != nil || !allowed {
		return false, err
	}
	return true, fetch()
}

func (s *Service) symbol(ctx context.Context, ticker string) (symbolMetadata, error) {
	value, err, _ := s.flights.Do("s:"+ticker, func() (any, error) {
		now := s.now()
		cached, err := s.store.symbol(ctx, ticker, now)
		if err != nil {
			return nil, err
		}
		if cached.present && cached.fresh {
			if !cached.known {
				return nil, errUnknownSymbol
			}
			return cached.meta, nil
		}
		var meta symbolMetadata
		spent, fetchErr := s.spend(ctx, ticker, func() (err error) {
			meta, err = s.provider.metadata(ctx, ticker)
			return err
		})
		switch {
		case spent && errors.Is(fetchErr, errUnknownSymbol):
			return nil, errors.Join(errUnknownSymbol, s.store.putSymbol(ctx, ticker, false, symbolMetadata{}, now.Add(unknownSymbolLifetime)))
		case spent && fetchErr == nil:
			return meta, s.store.putSymbol(ctx, ticker, true, meta, now.Add(knownSymbolLifetime))
		case cached.present && cached.known:
			return cached.meta, nil
		case cached.present:
			return nil, errUnknownSymbol
		}
		return nil, errUnavailable
	})
	if err != nil {
		if errors.Is(err, errUnknownSymbol) {
			return symbolMetadata{}, errUnknownSymbol
		}
		return symbolMetadata{}, err
	}
	return value.(symbolMetadata), nil
}

// Quotes returns summaries for known tickers, omitting unknown or unavailable ones.
func (s *Service) Quotes(ctx context.Context, tickers []string) []Quote {
	quotes := make([]Quote, 0, len(tickers))
	for _, ticker := range tickers {
		if quote, err := s.quote(ctx, ticker); err == nil {
			quotes = append(quotes, quote)
		}
	}
	return quotes
}

func (s *Service) quote(ctx context.Context, ticker string) (Quote, error) {
	meta, err := s.symbol(ctx, ticker)
	if err != nil {
		return Quote{}, err
	}
	value, err, _ := s.flights.Do("q:"+ticker, func() (any, error) {
		now := s.now()
		cached, err := s.store.quote(ctx, ticker, now)
		if err != nil {
			return nil, err
		}
		if cached.present && cached.fresh {
			return summarize(ticker, meta, cached.quote, now, false), nil
		}
		var live liveQuote
		spent, fetchErr := s.spend(ctx, ticker, func() (err error) {
			live, err = s.provider.quote(ctx, ticker)
			return err
		})
		if spent && errors.Is(fetchErr, errUnknownSymbol) {
			// Not traded on IEX: derive the latest close from daily history.
			if bars, _, historyErr := s.bars(ctx, ticker); historyErr == nil && len(bars) >= 2 {
				last, previous := bars[len(bars)-1], bars[len(bars)-2]
				asOf, _ := time.ParseInLocation(time.DateOnly, last.Date, newYork)
				live, fetchErr = liveQuote{Price: last.Close, PreviousClose: previous.Close, AsOf: asOf.Add(16 * time.Hour)}, nil
			}
		}
		if spent && fetchErr == nil {
			if live.AsOf.IsZero() {
				live.AsOf = now
			}
			return summarize(ticker, meta, live, now, false), s.store.putQuote(ctx, ticker, live, quoteExpiry(now))
		}
		if cached.present {
			return summarize(ticker, meta, cached.quote, now, true), nil
		}
		return nil, errUnavailable
	})
	if err != nil {
		return Quote{}, err
	}
	return value.(Quote), nil
}

// bars returns cached or freshly fetched daily history and whether it is stale.
func (s *Service) bars(ctx context.Context, ticker string) ([]Bar, bool, error) {
	value, err, _ := s.flights.Do("h:"+ticker, func() (any, error) {
		now := s.now()
		cached, err := s.store.history(ctx, ticker, now)
		if err != nil {
			return nil, err
		}
		if cached.present && cached.fresh {
			return cached, nil
		}
		var bars []Bar
		spent, fetchErr := s.spend(ctx, ticker, func() (err error) {
			bars, err = s.provider.history(ctx, ticker, now.AddDate(-historyYears, 0, -10))
			return err
		})
		if spent && fetchErr == nil && len(bars) > 0 {
			return cachedHistory{bars: bars, fresh: true, present: true}, s.store.putHistory(ctx, ticker, bars, historyExpiry(now))
		}
		if cached.present {
			return cached, nil
		}
		return nil, errUnavailable
	})
	if err != nil {
		return nil, false, err
	}
	history := value.(cachedHistory)
	return history.bars, !history.fresh, nil
}

// Chart returns rangeName's bars for ticker; the quote is best-effort.
// 1D returns 15-minute IEX bars for the latest session; 1W returns hourly IEX
// bars resampled from the same 15-minute cache, falling back to daily bars for
// symbols without IEX intraday coverage.
func (s *Service) Chart(ctx context.Context, ticker, rangeName string) (Chart, error) {
	start, ok := Ranges[rangeName]
	if !ok {
		return Chart{}, errors.New("unsupported range")
	}
	meta, err := s.symbol(ctx, ticker)
	if err != nil {
		return Chart{}, err
	}
	if rangeName == "1D" {
		intraday, stale, intradayErr := s.intradayBars(ctx, ticker)
		if intradayErr != nil {
			return Chart{}, intradayErr
		}
		chart := Chart{
			Ticker: ticker, Name: meta.Name, Exchange: meta.Exchange,
			Range: rangeName, Bars: sliceLatestSession(intraday), Stale: stale,
		}
		chart.YearHigh, chart.YearLow = s.cachedYearExtremes(ctx, ticker)
		if quote, quoteErr := s.quote(ctx, ticker); quoteErr == nil {
			chart.Quote = &quote
		}
		return chart, nil
	}
	if rangeName == "1W" {
		if intraday, stale, intradayErr := s.intradayBars(ctx, ticker); intradayErr == nil {
			if hourly := resampleHourlyWeek(intraday); len(hourly) >= 2 {
				chart := Chart{
					Ticker: ticker, Name: meta.Name, Exchange: meta.Exchange,
					Range: rangeName, Bars: hourly, Stale: stale,
				}
				chart.YearHigh, chart.YearLow = s.cachedYearExtremes(ctx, ticker)
				if quote, quoteErr := s.quote(ctx, ticker); quoteErr == nil {
					chart.Quote = &quote
				}
				return chart, nil
			}
		}
	}
	bars, stale, err := s.bars(ctx, ticker)
	if err != nil {
		return Chart{}, err
	}
	if len(bars) == 0 {
		return Chart{}, errUnavailable
	}
	last, _ := time.Parse(time.DateOnly, bars[len(bars)-1].Date)
	chart := Chart{Ticker: ticker, Name: meta.Name, Exchange: meta.Exchange, Range: rangeName, Bars: since(bars, start(last)), Stale: stale}
	chart.YearHigh, chart.YearLow = extremes(since(bars, last.AddDate(-1, 0, 0)))
	if quote, err := s.quote(ctx, ticker); err == nil {
		chart.Quote = &quote
	}
	return chart, nil
}

func since(bars []Bar, start time.Time) []Bar {
	cutoff := start.Format(time.DateOnly)
	for i, bar := range bars {
		if bar.Date >= cutoff {
			return bars[i:]
		}
	}
	return nil
}

func extremes(bars []Bar) (Decimal, Decimal) {
	var high float64
	low := math.Inf(1)
	for _, bar := range bars {
		high, low = max(high, bar.High, bar.Close), min(low, bar.Low, bar.Close)
	}
	if math.IsInf(low, 1) {
		low = 0
	}
	return Decimal(round(high)), Decimal(round(low))
}

func summarize(ticker string, meta symbolMetadata, live liveQuote, now time.Time, stale bool) Quote {
	change := live.Price - live.PreviousClose
	return Quote{
		Ticker: ticker, Name: meta.Name, Exchange: meta.Exchange,
		Price: Decimal(round(live.Price)), PreviousClose: Decimal(round(live.PreviousClose)),
		Change: Decimal(round(change)), ChangePercent: Decimal(math.Round(change/live.PreviousClose*10_000) / 100),
		AsOf: live.AsOf.UTC().Format(time.RFC3339), MarketOpen: sessionOpen(now), Stale: stale,
	}
}

// NormalizeTicker accepts the cashtag forms clients send ("aapl", "$BRK.B")
// and rejects anything that is not a plausible US listing symbol.
func NormalizeTicker(raw string) (string, bool) {
	ticker := strings.ToUpper(strings.TrimPrefix(strings.TrimSpace(raw), "$"))
	if len(ticker) == 0 || len(ticker) > 8 || ticker[0] < 'A' || ticker[0] > 'Z' {
		return "", false
	}
	dot := strings.IndexByte(ticker, '.')
	for i, char := range ticker {
		letter := char >= 'A' && char <= 'Z'
		if !(letter || (char >= '0' && char <= '9' && dot < 0) || (char == '.' && i == dot && i > 0 && i >= len(ticker)-3 && i < len(ticker)-1)) {
			return "", false
		}
	}
	// Tiingo spells share classes with a hyphen (BRK-B).
	return strings.Replace(ticker, ".", "-", 1), true
}
