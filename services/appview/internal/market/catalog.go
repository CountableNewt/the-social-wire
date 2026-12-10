package market

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	_ "embed"
	"strings"
	"sync"
)

//go:embed symbols.tsv.gz
var embeddedSymbolsGZ []byte

const (
	// DefaultSearchLimit is the default number of cashtag typeahead results.
	DefaultSearchLimit = 8
	// MaxSearchLimit caps one searchSymbols query.
	MaxSearchLimit = 15
	// MaxSearchQueryLength bounds the raw search input.
	MaxSearchQueryLength = 64
)

// SymbolMatch is a cashtag typeahead suggestion with optional warm cached quote.
type SymbolMatch struct {
	Ticker    string `json:"ticker"`
	Name      string `json:"name"`
	Exchange  string `json:"exchange,omitempty"`
	AssetType string `json:"assetType,omitempty"`
	Quote     *Quote `json:"quote,omitempty"`
}

type catalogEntry struct {
	ticker    string
	name      string
	nameLower string
	exchange  string
	assetType string
}

var (
	catalogOnce sync.Once
	catalogRows []catalogEntry
)

func loadCatalog() []catalogEntry {
	catalogOnce.Do(func() {
		reader, err := gzip.NewReader(bytes.NewReader(embeddedSymbolsGZ))
		if err != nil {
			return
		}
		defer reader.Close()
		scanner := bufio.NewScanner(reader)
		scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
		rows := make([]catalogEntry, 0, 14000)
		for scanner.Scan() {
			line := scanner.Text()
			parts := strings.Split(line, "\t")
			if len(parts) < 4 {
				continue
			}
			ticker := strings.TrimSpace(parts[0])
			name := strings.TrimSpace(parts[1])
			if ticker == "" || name == "" {
				continue
			}
			rows = append(rows, catalogEntry{
				ticker:    ticker,
				name:      name,
				nameLower: strings.ToLower(name),
				exchange:  strings.TrimSpace(parts[2]),
				assetType: strings.TrimSpace(parts[3]),
			})
		}
		catalogRows = rows
	})
	return catalogRows
}

// SearchSymbols searches the embedded US stock/ETF directory without consuming
// any upstream provider quota, and opportunistically attaches already-cached
// quotes from the shared SQLite/Turso cache when available.
func (s *Service) SearchSymbols(ctx context.Context, rawQuery string, limit int) []SymbolMatch {
	if limit <= 0 {
		limit = DefaultSearchLimit
	}
	if limit > MaxSearchLimit {
		limit = MaxSearchLimit
	}
	rows := loadCatalog()
	query := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(rawQuery), "$"))

	matched := make([]catalogEntry, 0, limit)
	if query == "" {
		// Surface the top equities & ETFs when the user has only typed "$".
		for _, row := range rows {
			if len(matched) >= limit {
				break
			}
			matched = append(matched, row)
		}
	} else {
		tickerQuery := strings.ToUpper(strings.ReplaceAll(query, ".", "-"))
		nameQuery := strings.ToLower(query)

		exact := make([]catalogEntry, 0, 2)
		prefix := make([]catalogEntry, 0, limit)
		wordMatch := make([]catalogEntry, 0, limit)
		contains := make([]catalogEntry, 0, limit)

		for _, row := range rows {
			switch {
			case row.ticker == tickerQuery:
				exact = append(exact, row)
			case strings.HasPrefix(row.ticker, tickerQuery):
				if len(prefix) < limit {
					prefix = append(prefix, row)
				}
			case hasWordPrefix(row.nameLower, nameQuery):
				if len(wordMatch) < limit {
					wordMatch = append(wordMatch, row)
				}
			case strings.Contains(row.nameLower, nameQuery):
				if len(contains) < limit {
					contains = append(contains, row)
				}
			}
		}

		for _, bucket := range [][]catalogEntry{exact, prefix, wordMatch, contains} {
			for _, row := range bucket {
				if len(matched) >= limit {
					break
				}
				matched = append(matched, row)
			}
			if len(matched) >= limit {
				break
			}
		}
	}

	results := make([]SymbolMatch, len(matched))
	for i, row := range matched {
		results[i] = SymbolMatch{
			Ticker:    row.ticker,
			Name:      row.name,
			Exchange:  row.exchange,
			AssetType: row.assetType,
		}
	}
	s.enrichWarmQuotes(ctx, results)
	return results
}

func hasWordPrefix(text, prefix string) bool {
	if strings.HasPrefix(text, prefix) {
		return true
	}
	for i := 1; i < len(text); i++ {
		prev := text[i-1]
		if (prev == ' ' || prev == '-' || prev == '/' || prev == '(' || prev == '.') && strings.HasPrefix(text[i:], prefix) {
			return true
		}
	}
	return false
}

// enrichWarmQuotes attaches already-cached quotes from market_quotes without
// ever calling Tiingo or touching provider budget.
func (s *Service) enrichWarmQuotes(ctx context.Context, matches []SymbolMatch) {
	if len(matches) == 0 || s.store.db == nil {
		return
	}
	if !s.ready.Load() {
		ready, err := s.store.ready(ctx)
		if err != nil || !ready {
			return
		}
		s.ready.Store(true)
	}
	now := s.now()
	for i := range matches {
		cached, err := s.store.quote(ctx, matches[i].Ticker, now)
		if err != nil || !cached.present {
			continue
		}
		meta := symbolMetadata{Name: matches[i].Name, Exchange: matches[i].Exchange}
		if sym, err := s.store.symbol(ctx, matches[i].Ticker, now); err == nil && sym.present && sym.known {
			if sym.meta.Name != "" {
				meta.Name = sym.meta.Name
			}
			if sym.meta.Exchange != "" {
				meta.Exchange = sym.meta.Exchange
			}
		}
		quote := summarize(matches[i].Ticker, meta, cached.quote, now, !cached.fresh)
		matches[i].Quote = &quote
	}
}
