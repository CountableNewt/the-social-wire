package market

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const tiingoBaseURL = "https://api.tiingo.com"

// errUnknownSymbol means Tiingo has no listing for the ticker.
var errUnknownSymbol = errors.New("unknown market symbol")

// tiingo is the only component that holds the provider token.
type tiingo struct {
	client  *http.Client
	baseURL string
	token   string
}

type symbolMetadata struct {
	Name     string
	Exchange string
}

type liveQuote struct {
	Price         float64
	PreviousClose float64
	AsOf          time.Time
}

func (t *tiingo) metadata(ctx context.Context, ticker string) (symbolMetadata, error) {
	var body struct {
		Name         string `json:"name"`
		ExchangeCode string `json:"exchangeCode"`
	}
	if err := t.get(ctx, "/tiingo/daily/"+url.PathEscape(strings.ToLower(ticker)), nil, &body); err != nil {
		return symbolMetadata{}, err
	}
	return symbolMetadata{Name: strings.TrimSpace(body.Name), Exchange: strings.TrimSpace(body.ExchangeCode)}, nil
}

// quote reads Tiingo's derived IEX reference price. It returns errUnknownSymbol
// when IEX has no row, such as for securities that do not trade there.
func (t *tiingo) quote(ctx context.Context, ticker string) (liveQuote, error) {
	var rows []struct {
		TngoLast  *float64  `json:"tngoLast"`
		PrevClose *float64  `json:"prevClose"`
		Timestamp time.Time `json:"timestamp"`
	}
	if err := t.get(ctx, "/iex/"+url.PathEscape(strings.ToLower(ticker)), nil, &rows); err != nil {
		return liveQuote{}, err
	}
	if len(rows) == 0 || rows[0].TngoLast == nil || rows[0].PrevClose == nil || *rows[0].TngoLast <= 0 || *rows[0].PrevClose <= 0 {
		return liveQuote{}, errUnknownSymbol
	}
	return liveQuote{Price: *rows[0].TngoLast, PreviousClose: *rows[0].PrevClose, AsOf: rows[0].Timestamp}, nil
}

// history reads split- and dividend-adjusted daily bars since start.
func (t *tiingo) history(ctx context.Context, ticker string, start time.Time) ([]Bar, error) {
	var rows []struct {
		Date      time.Time `json:"date"`
		AdjOpen   float64   `json:"adjOpen"`
		AdjHigh   float64   `json:"adjHigh"`
		AdjLow    float64   `json:"adjLow"`
		AdjClose  float64   `json:"adjClose"`
		AdjVolume float64   `json:"adjVolume"`
	}
	query := url.Values{"startDate": {start.Format(time.DateOnly)}, "resampleFreq": {"daily"}}
	if err := t.get(ctx, "/tiingo/daily/"+url.PathEscape(strings.ToLower(ticker))+"/prices", query, &rows); err != nil {
		return nil, err
	}
	bars := make([]Bar, 0, len(rows))
	for _, row := range rows {
		if row.AdjClose <= 0 {
			continue
		}
		bars = append(bars, Bar{
			Date: row.Date.UTC().Format(time.DateOnly), Open: row.AdjOpen, High: row.AdjHigh,
			Low: row.AdjLow, Close: row.AdjClose, Volume: int64(row.AdjVolume),
		})
	}
	return bars, nil
}

// intraday reads IEX regular-session bars resampled at freq (e.g. "15min") since start.
func (t *tiingo) intraday(ctx context.Context, ticker string, start time.Time, freq string) ([]Bar, error) {
	var rows []struct {
		Date   time.Time `json:"date"`
		Open   float64   `json:"open"`
		High   float64   `json:"high"`
		Low    float64   `json:"low"`
		Close  float64   `json:"close"`
		Volume float64   `json:"volume"`
	}
	query := url.Values{
		"startDate":    {start.Format(time.DateOnly)},
		"resampleFreq": {freq},
		"columns":      {"open,high,low,close,volume"},
	}
	if err := t.get(ctx, "/iex/"+url.PathEscape(strings.ToLower(ticker))+"/prices", query, &rows); err != nil {
		return nil, err
	}
	bars := make([]Bar, 0, len(rows))
	for _, row := range rows {
		if row.Close <= 0 || row.Date.IsZero() {
			continue
		}
		bars = append(bars, Bar{
			Date: row.Date.UTC().Format(time.RFC3339), Open: row.Open, High: row.High,
			Low: row.Low, Close: row.Close, Volume: int64(row.Volume),
		})
	}
	return bars, nil
}

func (t *tiingo) get(ctx context.Context, path string, query url.Values, out any) error {
	target := t.baseURL + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Token "+t.token)
	request.Header.Set("Accept", "application/json")
	response, err := t.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	switch {
	case response.StatusCode == http.StatusNotFound:
		return errUnknownSymbol
	case response.StatusCode != http.StatusOK:
		return fmt.Errorf("tiingo returned %d", response.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(out)
}
