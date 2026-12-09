package market

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

const SchemaID = "market-data-cache-v1"

var marketTables = []string{"market_symbols", "market_quotes", "market_histories", "market_provider_budget", "market_symbol_months"}

// Migrate adds the shared provider cache. Every table is additive and owned by
// this package; dropping them only discards cached public market data.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	return db.Migrate(ctx, []sqlitedb.Migration{{ID: SchemaID, Apply: func(tx *sql.Tx) error {
		return sqlitedb.ExecAll(tx,
			`CREATE TABLE IF NOT EXISTS market_symbols (
				ticker TEXT PRIMARY KEY, known INTEGER NOT NULL CHECK(known IN (0,1)),
				name TEXT NOT NULL, exchange TEXT NOT NULL, expires_at_us INTEGER NOT NULL)`,
			`CREATE TABLE IF NOT EXISTS market_quotes (
				ticker TEXT PRIMARY KEY, price REAL NOT NULL, previous_close REAL NOT NULL,
				as_of_us INTEGER NOT NULL, expires_at_us INTEGER NOT NULL)`,
			`CREATE TABLE IF NOT EXISTS market_histories (
				ticker TEXT PRIMARY KEY, bars TEXT NOT NULL, expires_at_us INTEGER NOT NULL)`,
			`CREATE TABLE IF NOT EXISTS market_provider_budget (
				window_key TEXT PRIMARY KEY, requests INTEGER NOT NULL, expires_at_us INTEGER NOT NULL)`,
			`CREATE TABLE IF NOT EXISTS market_symbol_months (
				month TEXT NOT NULL, ticker TEXT NOT NULL, PRIMARY KEY(month, ticker))`,
		)
	}}})
}

// VerifySchema checks the actual columns after an explicit hosted initialization.
// A recorded migration alone cannot prove the cache is usable.
func VerifySchema(ctx context.Context, db *sqlitedb.DB) error {
	rows, err := db.Reader().QueryContext(ctx, `SELECT
		s.ticker, s.known, s.name, s.exchange, s.expires_at_us,
		q.ticker, q.price, q.previous_close, q.as_of_us, q.expires_at_us,
		h.ticker, h.bars, h.expires_at_us, b.window_key, b.requests, b.expires_at_us,
		m.month, m.ticker
		FROM market_symbols s, market_quotes q, market_histories h,
			market_provider_budget b, market_symbol_months m LIMIT 0`)
	if err != nil {
		return err
	}
	defer rows.Close()
	rows.Next()
	return rows.Err()
}

type store struct{ db *sqlitedb.DB }

// ready reports whether this environment's initializer has created the cache.
// Hosted Turso serving never applies migrations, so the feature stays dark
// until `AppView --initialize-only` has run for that environment.
func (s store) ready(ctx context.Context) (bool, error) {
	var count int
	err := s.db.Reader().QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN (?,?,?,?,?)`,
		marketTables[0], marketTables[1], marketTables[2], marketTables[3], marketTables[4]).Scan(&count)
	return count == len(marketTables), err
}

type cachedSymbol struct {
	known   bool
	meta    symbolMetadata
	fresh   bool
	present bool
}

func (s store) symbol(ctx context.Context, ticker string, now time.Time) (cachedSymbol, error) {
	var known int
	var expires int64
	var found cachedSymbol
	err := s.db.Reader().QueryRowContext(ctx, `SELECT known,name,exchange,expires_at_us FROM market_symbols WHERE ticker=?`, ticker).
		Scan(&known, &found.meta.Name, &found.meta.Exchange, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return cachedSymbol{}, nil
	}
	if err != nil {
		return cachedSymbol{}, err
	}
	found.present, found.known, found.fresh = true, known == 1, now.UnixMicro() < expires
	return found, nil
}

func (s store) putSymbol(ctx context.Context, ticker string, known bool, meta symbolMetadata, expires time.Time) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO market_symbols(ticker,known,name,exchange,expires_at_us) VALUES(?,?,?,?,?)
		ON CONFLICT(ticker) DO UPDATE SET known=excluded.known,name=excluded.name,exchange=excluded.exchange,expires_at_us=excluded.expires_at_us`,
		ticker, known, meta.Name, meta.Exchange, expires.UnixMicro())
	return err
}

type cachedQuote struct {
	quote   liveQuote
	fresh   bool
	present bool
}

func (s store) quote(ctx context.Context, ticker string, now time.Time) (cachedQuote, error) {
	var asOf, expires int64
	var found cachedQuote
	err := s.db.Reader().QueryRowContext(ctx, `SELECT price,previous_close,as_of_us,expires_at_us FROM market_quotes WHERE ticker=?`, ticker).
		Scan(&found.quote.Price, &found.quote.PreviousClose, &asOf, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return cachedQuote{}, nil
	}
	if err != nil {
		return cachedQuote{}, err
	}
	found.quote.AsOf, found.present, found.fresh = time.UnixMicro(asOf).UTC(), true, now.UnixMicro() < expires
	return found, nil
}

func (s store) putQuote(ctx context.Context, ticker string, quote liveQuote, expires time.Time) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO market_quotes(ticker,price,previous_close,as_of_us,expires_at_us) VALUES(?,?,?,?,?)
		ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,previous_close=excluded.previous_close,as_of_us=excluded.as_of_us,expires_at_us=excluded.expires_at_us`,
		ticker, quote.Price, quote.PreviousClose, quote.AsOf.UnixMicro(), expires.UnixMicro())
	return err
}

type cachedHistory struct {
	bars    []Bar
	fresh   bool
	present bool
}

func (s store) history(ctx context.Context, ticker string, now time.Time) (cachedHistory, error) {
	var raw string
	var expires int64
	err := s.db.Reader().QueryRowContext(ctx, `SELECT bars,expires_at_us FROM market_histories WHERE ticker=?`, ticker).Scan(&raw, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return cachedHistory{}, nil
	}
	if err != nil {
		return cachedHistory{}, err
	}
	bars, err := decodeBars([]byte(raw))
	if err != nil {
		// A malformed row is a cache miss, not a failure.
		return cachedHistory{}, nil
	}
	return cachedHistory{bars: bars, present: true, fresh: now.UnixMicro() < expires}, nil
}

func (s store) putHistory(ctx context.Context, ticker string, bars []Bar, expires time.Time) error {
	raw, err := encodeBars(bars)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO market_histories(ticker,bars,expires_at_us) VALUES(?,?,?)
		ON CONFLICT(ticker) DO UPDATE SET bars=excluded.bars,expires_at_us=excluded.expires_at_us`,
		ticker, string(raw), expires.UnixMicro())
	return err
}

// Limits sit below Tiingo's free Starter plan (50/hour, 1,000/day, 500 unique
// symbols/month) so retries and clock skew between instances stay inside it.
type limits struct {
	hourly, daily, monthlySymbols int
}

var starterLimits = limits{hourly: 45, daily: 900, monthlySymbols: 450}

// reserve atomically claims one provider request for ticker, across every
// Function instance. It returns false instead of exceeding any plan limit.
func (s store) reserve(ctx context.Context, ticker string, now time.Time, limit limits) (bool, error) {
	utc := now.UTC()
	hour, day, month := "h:"+utc.Format("2006010215"), "d:"+utc.Format("20060102"), utc.Format("200601")
	allowed := false
	err := s.db.Write(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM market_provider_budget WHERE expires_at_us<?`, utc.UnixMicro()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM market_symbol_months WHERE month<?`, month); err != nil {
			return err
		}
		used := func(key string) (int, error) {
			var count int
			err := tx.QueryRowContext(ctx, `SELECT requests FROM market_provider_budget WHERE window_key=?`, key).Scan(&count)
			if errors.Is(err, sql.ErrNoRows) {
				return 0, nil
			}
			return count, err
		}
		hourly, err := used(hour)
		if err != nil {
			return err
		}
		daily, err := used(day)
		if err != nil {
			return err
		}
		var seen, symbols int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM market_symbol_months WHERE month=? AND ticker=?`, month, ticker).Scan(&seen); err != nil {
			return err
		}
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM market_symbol_months WHERE month=?`, month).Scan(&symbols); err != nil {
			return err
		}
		if hourly >= limit.hourly || daily >= limit.daily || (seen == 0 && symbols >= limit.monthlySymbols) {
			return nil
		}
		for key, expires := range map[string]time.Time{hour: utc.Truncate(time.Hour).Add(time.Hour), day: utc.Truncate(24 * time.Hour).Add(24 * time.Hour)} {
			if _, err := tx.ExecContext(ctx, `INSERT INTO market_provider_budget(window_key,requests,expires_at_us) VALUES(?,1,?)
				ON CONFLICT(window_key) DO UPDATE SET requests=requests+1`, key, expires.UnixMicro()); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO market_symbol_months(month,ticker) VALUES(?,?)`, month, ticker); err != nil {
			return err
		}
		allowed = true
		return nil
	})
	return allowed, err
}
