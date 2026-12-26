package webbridge

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func TestWebGatewayCredentials(t *testing.T) {
	for raw, want := range map[string]string{
		"dGVzdA==":                     "dGVzdA==",
		"the-social-wire-web=dGVzdA==": "dGVzdA==",
		"other=wrong; the-social-wire-web:correct,third=x": "correct",
		"alpha-web=one,beta-web=two":                       "",
	} {
		if got := officialCredential(raw); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
	for appEnv, base := range map[string]string{"local": "http://127.0.0.1:8080", "dev": "https://api.testing.latr.link", "prod": "https://api.latr.link"} {
		g := newGateway(config.Env{"APP_ENV": appEnv, "LATR_GATEWAY_CLIENT_ID": webID, "LATR_GATEWAY_API_KEY": "secret"}, http.DefaultClient)
		if g.base != base || g.auth.Get("X-Latr-Client-Id") != webID || g.auth.Get("X-Latr-API-Key") != "secret" {
			t.Errorf("bad configuration in %s", appEnv)
		}
	}
	for _, env := range []config.Env{{"APP_ENV": "prod", "LATR_IOS_PROXY_CLIENT_CREDENTIAL": "ios"}, {"APP_ENV": "dev", "LATR_GATEWAY_CLIENT_CREDENTIAL": "official", "LATR_GATEWAY_URL": "http://127.0.0.1:8080"}} {
		router := httpx.NewRouter()
		Register(router, env, http.DefaultClient)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", "/api/latr-gateway/xrpc/link.latr.bookmarks.listBookmarks", nil))
		if w.Code != 503 || !strings.Contains(w.Body.String(), "missing_client_credential") {
			t.Errorf("unexpected response %d %s", w.Code, w.Body.String())
		}
	}
}

func TestWebGatewayForwarding(t *testing.T) {
	const path = "/xrpc/link.latr.bookmarks.setState?tag=a%20b"
	for _, method := range []string{"GET", "POST", "PATCH", "DELETE"} {
		t.Run(method, func(t *testing.T) {
			payload := ""
			if method != "GET" {
				payload = `{"state":"archived"}`
			}
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil || string(body) != payload || r.Method != method || r.URL.RequestURI() != path {
					t.Errorf("request changed: %v %s %s %q", err, r.Method, r.URL.RequestURI(), body)
				}
				for key, value := range map[string]string{
					"Authorization": "DPoP user-token", "DPoP": "gateway-proof", "X-Latr-Forwarded-DPoP": "web-proof",
					"X-Latr-Forwarded-Authorization": "DPoP user-token", "X-ATProto-Upstream-DPoP": "pds-proof",
					"X-Latr-Official-Client": "official-secret", "X-Latr-Gateway-DPoP": "", "Cookie": "", "X-Latr-API-Key": "",
					"X-Forwarded-Host": r.Host, "X-Forwarded-Proto": "https", "X-Original-URI": "/api/latr-gateway" + path,
					"Accept": "application/json", "Content-Type": "application/json",
				} {
					if got := r.Header.Get(key); got != value {
						t.Errorf("%s: got %s, want %s", key, got, value)
					}
				}
				w.Header().Set("DPoP-Nonce", "nonce")
				w.Header().Set("X-Latr-Official-Client", "official-secret")
				w.Header().Set("Set-Cookie", "never")
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(401)
				_, _ = io.WriteString(w, `{"error":"invalid_dpop"}`)
			}))
			defer server.Close()
			for _, appEnv := range []string{"dev", "prod"} {
				router := httpx.NewRouter()
				Register(router, config.Env{"APP_ENV": appEnv, "LATR_GATEWAY_URL": server.URL, "LATR_GATEWAY_CLIENT_CREDENTIAL": "official-secret", "LATR_GATEWAY_CLIENT_ID": webID, "LATR_GATEWAY_API_KEY": "ignored"}, server.Client())
				req := httptest.NewRequest(method, "/api/latr-gateway"+path, strings.NewReader(payload))
				for key, value := range map[string]string{"Authorization": "DPoP user-token", "DPoP": "web-proof", "X-Latr-Gateway-DPoP": "gateway-proof", "X-ATProto-Upstream-DPoP": "pds-proof", "X-Latr-Official-Client": "forged", "Cookie": "private", "Accept": "application/json", "Content-Type": "application/json"} {
					req.Header.Set(key, value)
				}
				w := httptest.NewRecorder()
				router.ServeHTTP(w, req)
				if w.Code != 401 || w.Header().Get("DPoP-Nonce") != "nonce" || w.Header().Get("Set-Cookie") != "" || w.Header().Get("X-Latr-Official-Client") != "" || w.Body.String() != `{"error":"invalid_dpop"}` {
					t.Fatalf("unexpected reply %d %v %s", w.Code, w.Header(), w.Body.String())
				}
				if (appEnv == "dev") != (w.Header().Get("X-Latr-Upstream-Error") == "invalid_dpop") || (appEnv == "dev") != (w.Header().Get("X-Latr-Proxy-Auth-Debug") != "") {
					t.Error("wrong diagnostics policy")
				}
			}
		})
	}
}

func TestWebGatewayDiagnosticsAndRedirects(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/xrpc/link.latr.auth.probe":
			if r.Header.Get("Authorization") != "" || r.Header.Get("X-Latr-API-Key") != "secret-key-do-not-expose" {
				t.Error("diagnostics must use only app credentials")
			}
			w.WriteHeader(401)
			_, _ = io.WriteString(w, `{"error":"AuthRequired"}`)
		case "/redirect":
			http.Redirect(w, r, "/forbidden", 302)
		default:
			t.Error("followed redirect")
		}
	}))
	defer server.Close()
	for appEnv, want := range map[string]int{"dev": 200, "prod": 404} {
		router := httpx.NewRouter()
		Register(router, config.Env{"APP_ENV": appEnv, "LATR_GATEWAY_URL": server.URL, "LATR_GATEWAY_CLIENT_ID": webID, "LATR_GATEWAY_API_KEY": "secret-key-do-not-expose"}, server.Client())
		req := httptest.NewRequest("GET", "/api/latr-gateway/debug/credentials", nil)
		req.Header.Set("Authorization", "private")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want || strings.Contains(w.Body.String(), "secret") || (appEnv == "dev" && !strings.Contains(w.Body.String(), "[redacted]")) {
			t.Errorf("unexpected probe %d %s", w.Code, w.Body.String())
		}
		w = httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", "/api/latr-gateway/redirect", nil))
		if w.Code != 302 || w.Header().Get("Location") != "" {
			t.Errorf("unexpected redirect %d", w.Code)
		}
	}
}

func TestLegacyClipLinks(t *testing.T) {
	router := httpx.NewRouter()
	Register(router, config.Env{}, http.DefaultClient)
	for _, method := range []string{"GET", "HEAD"} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(method, "/podcast-clips/old/clip.mp3", nil))
		if w.Code != 410 || w.Header().Get("X-Robots-Tag") != "noindex" || (method == "GET") != strings.Contains(w.Body.String(), "no longer available") {
			t.Errorf("wrong clip response %d %s", w.Code, w.Body.String())
		}
	}
}

func TestWebGatewayClientCredentialProbe(t *testing.T) {
	for code, want := range map[string]int{"missing_auth": 200, "AuthRequired": 200, "ClientAuthRequired": 503, "InvalidToken": 503} {
		t.Run(code, func(t *testing.T) {
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(401)
				_, _ = io.WriteString(w, `{"error":"`+code+`"}`)
			}))
			defer server.Close()
			router := httpx.NewRouter()
			Register(router, config.Env{"APP_ENV": "dev", "LATR_GATEWAY_URL": server.URL, "LATR_GATEWAY_CLIENT_CREDENTIAL": "official"}, server.Client())
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest("GET", "/api/latr-gateway/debug/credentials", nil))
			if w.Code != want {
				t.Fatalf("status %d, expected %d", w.Code, want)
			}
		})
	}
}
