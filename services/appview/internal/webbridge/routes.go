// Package webbridge handles same-origin browser requests routed to AppView.
package webbridge

import (
	"io"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func Register(router *httpx.Router, env config.Env, client *http.Client) {
	proxy := newGateway(env, client)
	router.Get("/api/latr-gateway/debug/credentials", proxy.diagnostics)
	group := router.Group()
	group.Get("/api/latr-gateway/{path...}", proxy.forward)
	group.Post("/api/latr-gateway/{path...}", proxy.forward)
	group.Patch("/api/latr-gateway/{path...}", proxy.forward)
	group.Delete("/api/latr-gateway/{path...}", proxy.forward)
	router.Get("/podcast-clips/{path...}", func(w http.ResponseWriter, r *http.Request) error {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Header().Set("X-Robots-Tag", "noindex")
		w.WriteHeader(http.StatusGone)
		if r.Method != http.MethodHead {
			_, err := io.WriteString(w, "This podcast clip is no longer available.")
			return err
		}
		return nil
	})
}
