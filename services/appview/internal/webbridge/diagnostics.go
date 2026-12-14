package webbridge

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func authDiagnostics(in, out http.Header) string {
	presence := func(v string) string {
		if v != "" {
			return "present"
		}
		return "missing"
	}
	scheme := func(v string) string {
		if name, _, ok := strings.Cut(v, " "); ok && (strings.EqualFold(name, "Bearer") || strings.EqualFold(name, "DPoP")) {
			return name
		}
		return presence(v)
	}
	return strings.Join([]string{
		"inAuth:" + scheme(in.Get("Authorization")),
		"inDpop:" + presence(in.Get("DPoP")),
		"inLatrDpop:" + presence(in.Get("X-Latr-Gateway-DPoP")),
		"inUpstreamDpop:" + presence(in.Get("X-ATProto-Upstream-DPoP")),
		"outAuth:" + scheme(out.Get("Authorization")),
		"outDpop:" + presence(out.Get("DPoP")),
		"outUpstreamDpop:" + presence(out.Get("X-ATProto-Upstream-DPoP")),
		"outForwardedDpop:" + presence(out.Get("X-Latr-Forwarded-DPoP")),
	}, ";")
}

func (g gateway) diagnostics(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	if g.appEnv != "local" && g.appEnv != "dev" {
		return httpx.JSON(w, 404, map[string]string{"error": "not_available"})
	}
	ok, status, code, reason := false, 0, "missing_env", credentialsHelp
	if g.authMode != "none" && g.base != "" {
		response, err := g.send(r.Context(), "GET", "/xrpc/link.latr.auth.probe", nil, http.Header{"Accept": {"application/json"}})
		if err != nil {
			code, reason = "gateway_unreachable", "Could not reach the gateway."
		} else {
			defer response.Body.Close()
			var result struct {
				Error string `json:"error"`
			}
			_ = json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&result)
			status = response.StatusCode
			// A diagnostics request must never reflect arbitrary upstream strings.
			switch result.Error {
			case "AuthRequired":
				code = "missing_auth"
			case "ClientAuthRequired":
				code = "invalid_client_credential"
			case "", "missing_auth", "invalid_client_credential", "client_forbidden", "missing_client_credential":
				code = result.Error
			default:
				code = "gateway_error"
			}
			ok = (status == 401 && code == "missing_auth") || (status >= 200 && status < 300)
			if ok {
				reason = "Gateway accepted app credentials."
			} else {
				reason = "Check the client credentials and gateway host."
			}
		}
	}
	present := map[string]bool{}
	for _, name := range []string{"LATR_GATEWAY_CLIENT_ID", "LATR_GATEWAY_API_KEY", "LATR_GATEWAY_CLIENT_CREDENTIAL", "LATR_GATEWAY_OFFICIAL_CLIENT_CREDENTIALS", "LATR_GATEWAY_URL", "NEXT_PUBLIC_LATR_GATEWAY_URL"} {
		present[name] = g.env.String(name) != ""
	}
	id, key := g.env.String("LATR_GATEWAY_CLIENT_ID"), g.env.String("LATR_GATEWAY_API_KEY")
	var hint, officialLength any
	warnings := []string{}
	if (id == "") != (key == "") {
		warnings = append(warnings, "Configure both LATR_GATEWAY_CLIENT_ID and LATR_GATEWAY_API_KEY.")
	}
	if g.authMode == "official-client" {
		officialLength = len(g.auth.Get("X-Latr-Official-Client"))
		if id != "" && key != "" {
			warnings = append(warnings, "Official credential takes precedence over split developer headers.")
		}
	} else if g.authMode == "split-developer" {
		if id != webID {
			warnings = append(warnings, "Expected the-social-wire-web for hosted gateways.")
		}
		hint = "[redacted]"
	}
	responseStatus := http.StatusServiceUnavailable
	if ok {
		responseStatus = http.StatusOK
	}
	return httpx.JSON(w, responseStatus, map[string]any{
		"appEnv": g.appEnv, "upstreamBaseUrl": g.base, "authMode": g.authMode, "clientId": id, "apiKeyPresent": g.authMode == "split-developer", "apiKeyHint": hint,
		"officialCredentialPresent": g.authMode == "official-client", "officialCredentialLength": officialLength, "envPresent": present, "warnings": warnings,
		"probe": map[string]any{"ok": ok, "status": status, "code": code, "interpretation": reason}, "helpText": credentialsHelp,
	})
}
