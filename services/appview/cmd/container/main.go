package main

import (
	"log/slog"
	"os"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/appviewruntime"
)

// One accepted image serves every AppView Function. Each service's wrapper sets
// only APPVIEW_SURFACE, so the platform import keeps the accepted filesystem.
func main() {
	surface, err := appviewruntime.ContainerSurface(os.Getenv("APPVIEW_SURFACE"))
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("AppView stopped", "error", err)
		os.Exit(1)
	}
	appviewruntime.Main(surface)
}
