package edge

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestScopesMatchPublishedMetadata(t *testing.T) {
	for _, tc := range []struct{ file, want string }{
		{"client-metadata.json", webScopes},
		{"ios-client-metadata.json", nativeScopes},
	} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "apps", "web", "public", tc.file))
		if err != nil {
			t.Fatalf("read %s: %v", tc.file, err)
		}
		var doc struct {
			Scope string `json:"scope"`
		}
		if err := json.Unmarshal(data, &doc); err != nil {
			t.Fatalf("decode %s: %v", tc.file, err)
		}
		if doc.Scope != tc.want {
			t.Errorf("%s scope drifted from the AppView constant", tc.file)
		}
	}
}

func TestNativeDeclarationPreservesInstalledClients(t *testing.T) {
	declared := make(map[string]bool)
	for _, scope := range strings.Fields(nativeScopes) {
		if declared[scope] {
			t.Fatalf("duplicate native declaration: %s", scope)
		}
		declared[scope] = true
	}
	legacy := strings.Fields(legacyNativeScopes)
	if len(legacy) != 93 {
		t.Fatalf("frozen installed-client declaration changed: %d scopes", len(legacy))
	}
	for _, scope := range append(strings.Fields(webRequestScopes), legacy...) {
		if !declared[scope] {
			t.Errorf("native metadata rejects an installed or new client scope: %s", scope)
		}
	}
	if !declared["blob:*/*"] || !declared["include:app.userinput.authFull"] {
		t.Fatal("native compatibility metadata lost historical grants")
	}
	if strings.Contains(webScopes, "blob:*/*") || strings.Contains(webScopes, "include:app.userinput.authFull") {
		t.Fatal("native compatibility grants leaked into current requested scopes")
	}
}
