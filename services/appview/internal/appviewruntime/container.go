package appviewruntime

import "errors"

// ContainerSurfaces lists every Function the shared container image can serve.
// All is excluded: each deployed service initializes only its own dependencies.
var ContainerSurfaces = []Surface{Reader, Publishing, Scheduling, Analytics, Integrations, Maintenance}

// ContainerSurface selects the surface a per-service container wrapper names.
func ContainerSurface(value string) (Surface, error) {
	for _, surface := range ContainerSurfaces {
		if string(surface) == value {
			return surface, nil
		}
	}
	return "", errors.New("APPVIEW_SURFACE must name one deployed AppView surface")
}
