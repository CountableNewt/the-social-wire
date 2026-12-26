package main

import (
	"log/slog"
	"os"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/appviewruntime"
)

// Require the consolidated release wrapper before starting the shared router.
func main() {
	surface, err := appviewruntime.ContainerSurface(os.Getenv("APPVIEW_SURFACE"))
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("AppView stopped", "error", err)
		os.Exit(1)
	}
	appviewruntime.Main(surface)
}
