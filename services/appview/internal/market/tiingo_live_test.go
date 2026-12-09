package market

import (
	"errors"
	"net/http"
	"os"
	"testing"
	"time"
)

// Spends four requests of the token's Tiingo budget; never runs by default.
func TestTiingoLiveAcceptance(t *testing.T) {
	token := os.Getenv("TSW_TIINGO_LIVE_TOKEN")
	if token == "" {
		t.Skip("set TSW_TIINGO_LIVE_TOKEN for provider acceptance")
	}
	provider := &tiingo{client: &http.Client{Timeout: 20 * time.Second}, baseURL: tiingoBaseURL, token: token}
	meta, err := provider.metadata(t.Context(), "AAPL")
	if err != nil || meta.Name == "" {
		t.Fatalf("metadata = %+v, %v", meta, err)
	}
	quote, err := provider.quote(t.Context(), "AAPL")
	if err != nil || quote.Price <= 0 || quote.PreviousClose <= 0 || quote.AsOf.IsZero() {
		t.Fatalf("quote = %+v, %v", quote, err)
	}
	bars, err := provider.history(t.Context(), "AAPL", time.Now().AddDate(0, -1, 0))
	if err != nil || len(bars) < 10 || bars[len(bars)-1].Close <= 0 {
		t.Fatalf("history returned %d bars, %v", len(bars), err)
	}
	if _, err := provider.metadata(t.Context(), "ZZZQXW"); !errors.Is(err, errUnknownSymbol) {
		t.Fatalf("unknown symbol error = %v", err)
	}
	t.Logf("%s (%s): price %.2f, previous close %.2f, as of %s; %d daily bars, last %s close %.2f",
		meta.Name, meta.Exchange, quote.Price, quote.PreviousClose, quote.AsOf.Format(time.RFC3339), len(bars), bars[len(bars)-1].Date, bars[len(bars)-1].Close)
}
