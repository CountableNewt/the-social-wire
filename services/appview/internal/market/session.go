package market

import "time"

var newYork = mustLocation("America/New_York")

func mustLocation(name string) *time.Location {
	location, err := time.LoadLocation(name)
	if err != nil {
		// Fixed EST keeps expiry math bounded if the zone database is absent.
		return time.FixedZone("EST", -5*60*60)
	}
	return location
}

// Regular US equity hours, extended to capture Tiingo's settled closing print.
// Exchange holidays are treated as trading days; that only costs a few
// redundant refreshes and never serves a price older than its cache window.
const (
	sessionOpenMinute  = 9*60 + 30
	sessionCloseMinute = 16*60 + 20
	historyReadyMinute = 18 * 60
	quoteRefresh       = 15 * time.Minute
)

func tradingDay(t time.Time) bool {
	return t.Weekday() != time.Saturday && t.Weekday() != time.Sunday
}

func minuteOfDay(t time.Time) int { return t.Hour()*60 + t.Minute() }

// sessionOpen reports whether intraday prices may still change.
func sessionOpen(now time.Time) bool {
	local := now.In(newYork)
	minute := minuteOfDay(local)
	return tradingDay(local) && minute >= sessionOpenMinute && minute < sessionCloseMinute
}

// quoteExpiry refreshes open-market quotes every quoteRefresh and keeps the
// closing quote until the next session opens.
func quoteExpiry(now time.Time) time.Time {
	if sessionOpen(now) {
		return now.Add(quoteRefresh)
	}
	return nextAt(now, sessionOpenMinute)
}

// historyExpiry keeps end-of-day bars until the next trading day's bars publish.
func historyExpiry(now time.Time) time.Time { return nextAt(now, historyReadyMinute) }

// nextAt returns the next trading-day instant at minute (New York time) after now.
func nextAt(now time.Time, minute int) time.Time {
	local := now.In(newYork)
	day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, newYork)
	for {
		candidate := time.Date(day.Year(), day.Month(), day.Day(), minute/60, minute%60, 0, 0, newYork)
		if tradingDay(candidate) && candidate.After(local) {
			return candidate
		}
		day = day.AddDate(0, 0, 1)
	}
}
