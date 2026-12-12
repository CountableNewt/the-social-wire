package webbridge

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

const credentialsHelp = "Set LATR_GATEWAY_CLIENT_CREDENTIAL or both LATR_GATEWAY_CLIENT_ID and LATR_GATEWAY_API_KEY for the matching L@tr gateway on AppView."
const webID = "the-social-wire-web"

type gateway struct {
	env      config.Env
	appEnv   string
	base     string
	authMode string
	auth     http.Header
	client   http.Client
}

// A single bare base64 credential may itself have trailing '=' padding.
func officialCredential(raw string) string {
	if !strings.ContainsAny(raw, ",;") {
		if i := strings.IndexAny(raw, "=:"); i > 0 && strings.Contains(raw[:i], "-") && strings.Trim(raw[i+1:], "= ") != "" {
			return strings.TrimSpace(raw[i+1:])
		}
		return raw
	}
	for entry := range strings.FieldsFuncSeq(raw, func(r rune) bool { return r == ',' || r == ';' }) {
		if i := strings.IndexAny(entry, "=:"); i > 0 && strings.TrimSpace(entry[:i]) == webID {
			return strings.TrimSpace(entry[i+1:])
		}
	}
	return ""
}

func newGateway(env config.Env, client *http.Client) gateway {
	g := gateway{env: env, appEnv: env.StringOr("APP_ENV", "local"), authMode: "none", auth: make(http.Header), client: *client}
	g.client.Timeout = 50 * time.Second
	g.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	defaults := map[string]string{"local": "http://127.0.0.1:8080", "dev": "https://api.testing.latr.link", "prod": "https://api.latr.link"}
	base := env.StringOr("LATR_GATEWAY_URL", env.StringOr("NEXT_PUBLIC_LATR_GATEWAY_URL", defaults[g.appEnv]))
	target, err := url.Parse(strings.TrimRight(base, "/"))
	if err == nil && target.Hostname() != "" && target.User == nil && target.RawQuery == "" && target.Fragment == "" {
		if target.Scheme == "https" {
			g.base = target.String()
		} else if target.Scheme == "http" && g.appEnv == "local" && (target.Hostname() == "localhost" || target.Hostname() == "127.0.0.1" || target.Hostname() == "::1") {
			g.base = target.String()
			// The public PDS transport deliberately refuses loopback addresses.
			g.client.Transport = http.DefaultTransport
		}
	}
	official := officialCredential(env.StringOr("LATR_GATEWAY_CLIENT_CREDENTIAL", env.String("LATR_GATEWAY_OFFICIAL_CLIENT_CREDENTIALS")))
	id, key := env.String("LATR_GATEWAY_CLIENT_ID"), env.String("LATR_GATEWAY_API_KEY")
	if official != "" {
		g.authMode = "official-client"
		g.auth.Set("X-Latr-Official-Client", official)
	} else if id != "" && key != "" {
		g.authMode = "split-developer"
		g.auth.Set("X-Latr-Client-Id", id)
		g.auth.Set("X-Latr-API-Key", key)
	}
	return g
}

func (g gateway) send(ctx context.Context, method, path string, body []byte, headers http.Header) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, g.base+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header = g.auth.Clone()
	for key, values := range headers {
		for _, value := range values {
			if value != "" {
				req.Header.Set(key, value)
			}
		}
	}
	req.Header.Set("X-Forwarded-Host", req.URL.Host)
	req.Header.Set("X-Forwarded-Proto", req.URL.Scheme)
	return g.client.Do(req)
}

func (g gateway) forward(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	if g.authMode == "none" || g.base == "" {
		return httpx.JSON(w, 503, map[string]string{"error": "missing_client_credential", "message": credentialsHelp})
	}
	path := strings.TrimPrefix(r.URL.EscapedPath(), "/api/latr-gateway")
	if r.URL.RawQuery != "" {
		path += "?" + r.URL.RawQuery
	}
	var body []byte
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		var err error
		body, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
		if err != nil {
			return httpx.Status(http.StatusRequestEntityTooLarge)
		}
	}
	// Three distinct proof audiences: browser proxy, L@tr and viewer PDS.
	headers := make(http.Header)
	for _, name := range []string{"Accept", "Content-Type", "Authorization", "X-ATProto-Upstream-DPoP"} {
		headers.Set(name, r.Header.Get(name))
	}
	headers.Set("X-Latr-Forwarded-Authorization", r.Header.Get("Authorization"))
	headers.Set("X-Latr-Forwarded-DPoP", r.Header.Get("DPoP"))
	headers.Set("DPoP", r.Header.Get("X-Latr-Gateway-DPoP"))
	headers.Set("X-Original-URI", r.URL.RequestURI())
	failure := func() error {
		return httpx.JSON(w, 502, map[string]string{"error": "gateway_unreachable", "message": "L@tr gateway request failed."})
	}
	reply, err := g.send(r.Context(), r.Method, path, body, headers)
	if err != nil {
		return failure()
	}
	defer reply.Body.Close()
	const limit = 8 << 20
	payload, err := io.ReadAll(io.LimitReader(reply.Body, limit+1))
	if err != nil || len(payload) > limit {
		return failure()
	}
	for _, name := range []string{"Content-Type", "DPoP-Nonce"} {
		if value := reply.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	if reply.StatusCode >= 400 {
		var result struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(payload, &result)
		if result.Error == "invalid_dpop" {
			slog.WarnContext(r.Context(), "L@tr gateway rejected DPoP", "method", r.Method, "webProof", r.Header.Get("DPoP") != "", "gatewayProof", headers.Get("DPoP") != "", "pdsProof", headers.Get("X-ATProto-Upstream-DPoP") != "")
		}
		if g.appEnv == "local" || g.appEnv == "dev" {
			w.Header().Set("X-Latr-Proxy-Auth-Debug", authDiagnostics(r.Header, headers))
			if result.Error != "" && len(result.Error) < 128 && !strings.ContainsAny(result.Error, "\r\n") {
				w.Header().Set("X-Latr-Upstream-Error", result.Error)
			}
		}
	}
	w.WriteHeader(reply.StatusCode)
	_, err = w.Write(payload)
	return err
}
