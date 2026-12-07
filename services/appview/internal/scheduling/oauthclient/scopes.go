package oauthclient

import (
	"net/url"
	"slices"
	"strings"
)

// Providers may reorder repeated collection selectors, expand default actions,
// or resolve "self" to the authenticated DID when issuing the scheduler grant.
func normalizedScope(scope, did string) string {
	if scope == "atproto" {
		return scope
	}
	head, query, _ := strings.Cut(scope, "?")
	kind, positional, hasPositional := strings.Cut(head, ":")
	param := ""
	switch kind {
	case "space":
		param = "spaceType"
	case "repo":
		param = "collection"
	case "blob":
		param = "accept"
	default:
		return ""
	}
	values, err := url.ParseQuery(query)
	if err != nil {
		return ""
	}
	if hasPositional {
		value, err := url.PathUnescape(positional)
		if err != nil || value == "" || values.Has(param) {
			return ""
		}
		values.Set(param, value)
	}
	for key := range values {
		slices.Sort(values[key])
	}
	if kind == "space" {
		if authority := values["authority"]; len(authority) == 1 && (authority[0] == "self" || authority[0] == did) {
			values.Del("authority")
		}
		if key := values["skey"]; len(key) == 1 && (key[0] == "*" || key[0] == "self") {
			values.Del("skey") // The scheduler only operates on the personal Space at "self".
		}
		if slices.Equal(values["action"], []string{"create", "delete", "read", "update"}) {
			values.Del("action")
		}
	}
	return kind + "?" + values.Encode()
}

var requiredScopes = func() []string {
	scopes := strings.Fields(Scope)
	for i, scope := range scopes {
		scopes[i] = normalizedScope(scope, "")
	}
	return scopes
}()

func hasScopes(scope, did string) bool {
	has := make(map[string]bool)
	for _, value := range strings.Fields(scope) {
		has[normalizedScope(value, did)] = true
	}
	for _, required := range requiredScopes {
		if !has[required] {
			return false
		}
	}
	return true
}

// Existing scheduler grants can still publish queued jobs. New public holds
// require the create/update grant, which is requested on the next connection.
func hasStoredScopes(scope, did string) bool {
	if hasScopes(scope, did) {
		return true
	}
	for _, grant := range strings.Fields(scope) {
		if normalizedScope(grant, did) == "repo?action=delete&collection=community.lexicon.calendar.event" {
			return hasScopes(scope+" repo:community.lexicon.calendar.event?action=create&action=update", did)
		}
	}
	return false
}
