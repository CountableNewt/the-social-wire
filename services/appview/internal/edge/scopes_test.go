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
	if strings.Contains(webRequestScopes, "blob:*/*") || strings.Contains(webRequestScopes, "include:app.userinput.authFull") {
		t.Fatal("native compatibility grants leaked into current requested scopes")
	}
}

func TestFollowPermissionLiteralCompatibility(t *testing.T) {
	old := "repo:app.bsky.graph.follow?action=create"
	current := old + "&action=delete"
	contains := func(scopes, wanted string) bool {
		for _, scope := range strings.Fields(scopes) {
			if scope == wanted {
				return true
			}
		}
		return false
	}
	for name, declaration := range map[string]string{"web": webScopes, "native": nativeScopes} {
		if !contains(declaration, old) || !contains(declaration, current) {
			t.Errorf("%s lost published follow permission literal", name)
		}
	}
	if contains(webRequestScopes, old) || !contains(webRequestScopes, current) {
		t.Fatal("new requests must use the complete current follow permission")
	}
}

func TestReaderLiteralUpgradeCompatibility(t *testing.T) {
	for _, old := range strings.Fields(legacyReaderScopes) {
		current := old + "&action=delete"
		for name, declaration := range map[string]string{"web": webScopes, "native": nativeScopes} {
			tokens := map[string]bool{}
			for _, token := range strings.Fields(declaration) {
				tokens[token] = true
			}
			if !tokens[old] || !tokens[current] {
				t.Errorf("%s rejects reader upgrade literal %s", name, old)
			}
		}
		for _, token := range strings.Fields(webRequestScopes) {
			if token == old {
				t.Errorf("legacy literal newly requested: %s", old)
			}
		}
	}
}

func TestHistoricalWebDeclarationsStayOutOfNewRequests(t *testing.T) {
	legacy := strings.Fields(historicalWebScopes)
	if len(legacy) != 33 {
		t.Fatalf("historical declaration changed: %d", len(legacy))
	}
	requested := map[string]bool{}
	for _, scope := range strings.Fields(webRequestScopes) {
		requested[scope] = true
	}
	for _, scope := range legacy {
		if requested[scope] {
			t.Errorf("historical literal newly requested: %s", scope)
		}
	}
	for _, metadata := range []string{webScopes, nativeScopes} {
		declared := map[string]bool{}
		for _, scope := range strings.Fields(metadata) {
			declared[scope] = true
		}
		for _, scope := range legacy {
			if !declared[scope] {
				t.Errorf("missing historical metadata literal %s", scope)
			}
		}
	}
}
