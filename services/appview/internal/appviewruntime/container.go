package appviewruntime

import "errors"

// ContainerSurface rejects stale wrappers before they can partially serve a release.
func ContainerSurface(value string) (Surface, error) {
	if value != string(All) {
		return "", errors.New("APPVIEW_SURFACE must be appview")
	}
	return All, nil
}
