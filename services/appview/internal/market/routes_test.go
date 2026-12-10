package market

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func serve(t *testing.T, service *Service, target string, signedIn bool) *httptest.ResponseRecorder {
	t.Helper()
	router := httpx.NewRouter()
	Register(router.Group(httpx.XRPCErrors()), service)
	request := httptest.NewRequest(http.MethodGet, target, nil)
	if signedIn {
		request = request.WithContext(reqctx.WithAuth(request.Context(), &reqctx.Auth{DID: "did:plc:viewer"}))
	}
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func TestRoutesRequireViewer(t *testing.T) {
	now := openNow
	service := testService(t, newFakeProvider(), &now)
	for _, target := range []string{"/xrpc/app.thesocialwire.market.getQuotes?tickers=AAPL", "/xrpc/app.thesocialwire.market.getChart?ticker=AAPL"} {
		if code := serve(t, service, target, false).Code; code != http.StatusUnauthorized {
			t.Errorf("%s returned %d", target, code)
		}
	}
}

func TestRoutesValidateInput(t *testing.T) {
	now := openNow
	service := testService(t, newFakeProvider(), &now)
	for _, target := range []string{
		"/xrpc/app.thesocialwire.market.getQuotes",
		"/xrpc/app.thesocialwire.market.getQuotes?tickers=A,B,C,D,E,F,G,H,I,J,K",
		"/xrpc/app.thesocialwire.market.getChart?ticker=AAPL&range=2D",
		"/xrpc/app.thesocialwire.market.getChart?ticker=1BAD",
	} {
		if code := serve(t, service, target, true).Code; code != http.StatusBadRequest {
			t.Errorf("%s returned %d", target, code)
		}
	}
}

func TestRoutesReportUnavailableWithoutToken(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	response := serve(t, New(db, config.Env{}, http.DefaultClient), "/xrpc/app.thesocialwire.market.getQuotes?tickers=AAPL", true)
	if response.Code != http.StatusServiceUnavailable || response.Header().Get("Retry-After") == "" {
		t.Fatalf("returned %d %v", response.Code, response.Header())
	}
}

func TestRoutesReportUnavailableBeforeInitialization(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	service := New(db, config.Env{"TIINGO_API_TOKEN": "fixture"}, http.DefaultClient)
	if code := serve(t, service, "/xrpc/app.thesocialwire.market.getChart?ticker=AAPL", true).Code; code != http.StatusServiceUnavailable {
		t.Fatalf("returned %d", code)
	}
}

func TestQuotesAndChartResponses(t *testing.T) {
	now := openNow
	service := testService(t, newFakeProvider(), &now)
	response := serve(t, service, "/xrpc/app.thesocialwire.market.getQuotes?tickers=aapl&tickers=$AAPL,WIDGET", true)
	var quotes struct{ Quotes []Quote }
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &quotes) != nil || len(quotes.Quotes) != 1 || quotes.Quotes[0].Ticker != "AAPL" {
		t.Fatalf("quotes returned %d %s", response.Code, response.Body)
	}
	chart := serve(t, service, "/xrpc/app.thesocialwire.market.getChart?ticker=AAPL&range=1Y", true)
	if chart.Code != http.StatusOK || chart.Header().Get("Cache-Control") != "private, max-age=300" {
		t.Fatalf("chart returned %d %s", chart.Code, chart.Body)
	}
	dayChart := serve(t, service, "/xrpc/app.thesocialwire.market.getChart?ticker=AAPL&range=1D", true)
	if dayChart.Code != http.StatusOK || dayChart.Header().Get("Cache-Control") != "private, max-age=300" {
		t.Fatalf("1D chart returned %d %s", dayChart.Code, dayChart.Body)
	}
	if missing := serve(t, service, "/xrpc/app.thesocialwire.market.getChart?ticker=WIDGET", true); missing.Code != http.StatusNotFound {
		t.Fatalf("unknown chart returned %d", missing.Code)
	}
}
