package edge

import (
	_ "embed"
	"strings"
)

// Frozen declaration published before the narrowed native authorization request.
// Keep these exact tokens until supported installed clients have migrated.
// They are metadata compatibility declarations, not scopes requested by new clients.
//
//go:embed legacy_ios_scopes.txt
var legacyNativeScopes string

var nativeScopes = nativeScopeDeclaration()

func nativeScopeDeclaration() string {
	seen := make(map[string]bool)
	var scopes []string
	for _, scope := range strings.Fields(webRequestScopes + " " + legacyNativeScopes + " " + legacyReaderScopes + " " + historicalWebScopeDeclaration + " " + legacyAppViewBoundRpcScopes) {
		if !seen[scope] {
			seen[scope] = true
			scopes = append(scopes, scope)
		}
	}
	return strings.Join(scopes, " ")
}
