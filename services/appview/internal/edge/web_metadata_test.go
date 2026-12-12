package edge

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func TestSameOriginBrowserMetadata(t *testing.T) {
	router := httpx.NewRouter()
	RegisterMetadata(router, config.Core{AppEnv: config.Dev, OAuthPublicOrigin: "https://web.example"})
	for _, path := range []string{webPath, "/client-metadata.json", "/api/oauth/web-client-metadata"} {
		for _, host := range []string{"testing.thesocialwire.app", "thesocialwire.app", "preview.vercel.app", "preview.example.com"} {
			r := httptest.NewRequest("GET", "https://internal"+path, nil)
			r.Header.Set("X-Forwarded-Host", host+",internal")
			r.Header.Set("X-Forwarded-Proto", "https,http")
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			var got metadataDocument
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "*" || got.ClientID != "https://"+host+webPath || len(got.RedirectURIs) != 1 || got.RedirectURIs[0] != "https://"+host+"/callback" || got.Scope != webScopes {
				t.Errorf("unexpected metadata at %s on %s", path, host)
			}
		}
	}
}

func TestLoopbackWebMetadataWithoutForwardedProtocol(t *testing.T) {
	router := httpx.NewRouter()
	RegisterMetadata(router, config.Core{AppEnv: config.Local})
	r := httptest.NewRequest("GET", "http://internal"+webPath, nil)
	r.Header.Set("X-Forwarded-Host", "127.0.0.1:3421")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	var got metadataDocument
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got.ClientID != "http://127.0.0.1:3421"+webPath {
		t.Fatalf("invalid loopback metadata: %v %q", err, got.ClientID)
	}
}
