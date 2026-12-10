package market

import (
	"context"
	"errors"
	"time"
)

const (
	intradayCacheSuffix  = ":15min"
	intradayLookbackDays = 10
	intradayFreq         = "15min"
)

// intradayBars returns cached or freshly fetched 15-minute IEX bars for ticker.
// Off-IEX symbols cache an empty slice until the next quote refresh window so
// callers can cleanly fall back to daily bars (1W) or show an empty 1D state.
func (s *Service) intradayBars(ctx context.Context, ticker string) ([]Bar, bool, error) {
	value, err, _ := s.flights.Do("i:"+ticker, func() (any, error) {
		now := s.now()
		key := ticker + intradayCacheSuffix
		cached, err := s.store.history(ctx, key, now)
		if err != nil {
			return nil, err
		}
		if cached.present && cached.fresh {
			return cached, nil
		}
		var bars []Bar
		start := now.In(newYork).AddDate(0, 0, -intradayLookbackDays)
		spent, fetchErr := s.spend(ctx, ticker, func() (err error) {
			bars, err = s.provider.intraday(ctx, ticker, start, intradayFreq)
			return err
		})
		if spent && errors.Is(fetchErr, errUnknownSymbol) {
			empty := []Bar{}
			return cachedHistory{bars: empty, fresh: true, present: true}, s.store.putHistory(ctx, key, empty, quoteExpiry(now))
		}
		if spent && fetchErr == nil {
			if bars == nil {
				bars = []Bar{}
			}
			return cachedHistory{bars: bars, fresh: true, present: true}, s.store.putHistory(ctx, key, bars, quoteExpiry(now))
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

// cachedYearExtremes reads 52-week high/low from already-cached daily history
// without spending any upstream provider budget.
func (s *Service) cachedYearExtremes(ctx context.Context, ticker string) (Decimal, Decimal) {
	cached, err := s.store.history(ctx, ticker, s.now())
	if err != nil || !cached.present || len(cached.bars) == 0 {
		return 0, 0
	}
	last, err := time.Parse(time.DateOnly, cached.bars[len(cached.bars)-1].Date)
	if err != nil {
		return 0, 0
	}
	return extremes(since(cached.bars, last.AddDate(-1, 0, 0)))
}

// sliceLatestSession keeps only the intraday bars belonging to the most recent
// New York trading day present in bars.
func sliceLatestSession(bars []Bar) []Bar {
	latestDay := ""
	for i := len(bars) - 1; i >= 0; i-- {
		if ts, err := time.Parse(time.RFC3339, bars[i].Date); err == nil {
			latestDay = ts.In(newYork).Format(time.DateOnly)
			break
		}
	}
	if latestDay == "" {
		return []Bar{}
	}
	out := make([]Bar, 0, 32)
	for _, bar := range bars {
		ts, err := time.Parse(time.RFC3339, bar.Date)
		if err != nil {
			continue
		}
		if ts.In(newYork).Format(time.DateOnly) == latestDay {
			out = append(out, bar)
		}
	}
	return out
}

// resampleHourlyWeek filters 15-minute bars to the last calendar week and
// aggregates each UTC/NY clock hour into one hourly OHLCV bar.
func resampleHourlyWeek(bars []Bar) []Bar {
	var latest time.Time
	for i := len(bars) - 1; i >= 0; i-- {
		if ts, err := time.Parse(time.RFC3339, bars[i].Date); err == nil {
			latest = ts.In(newYork)
			break
		}
	}
	if latest.IsZero() {
		return []Bar{}
	}
	cutoffDay := time.Date(latest.Year(), latest.Month(), latest.Day(), 0, 0, 0, 0, newYork).AddDate(0, 0, -7).Format(time.DateOnly)
	out := make([]Bar, 0, 48)
	var currentBucket time.Time
	for _, bar := range bars {
		ts, err := time.Parse(time.RFC3339, bar.Date)
		if err != nil {
			continue
		}
		if ts.In(newYork).Format(time.DateOnly) < cutoffDay {
			continue
		}
		bucket := ts.UTC().Truncate(time.Hour)
		if len(out) == 0 || !bucket.Equal(currentBucket) {
			currentBucket = bucket
			out = append(out, bar)
			continue
		}
		last := &out[len(out)-1]
		last.High = max(last.High, bar.High)
		last.Low = min(last.Low, bar.Low)
		last.Close = bar.Close
		last.Volume += bar.Volume
	}
	return out
}
