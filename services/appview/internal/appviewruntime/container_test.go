package appviewruntime

import "testing"

func TestContainerSurfaceAcceptsOnlyDeployedSurfaces(t *testing.T) {
	for _, surface := range ContainerSurfaces {
		got, err := ContainerSurface(string(surface))
		if err != nil || got != surface {
			t.Fatalf("ContainerSurface(%q) = %q, %v", surface, got, err)
		}
	}
	for _, value := range []string{"", "all", "Reader", " reader", "web"} {
		if _, err := ContainerSurface(value); err == nil {
			t.Fatalf("ContainerSurface(%q) accepted an undeployed surface", value)
		}
	}
}
