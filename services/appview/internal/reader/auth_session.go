package reader

import (
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

// authenticatedSession completes the normal OAuth/DPoP admission ceremony
// without depending on article projections or read-state recovery.
func authenticatedSession(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	return httpx.OK(w, map[string]string{"did": reqctx.AuthFrom(r.Context()).DID})
}
