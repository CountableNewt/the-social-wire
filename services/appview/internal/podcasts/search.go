package podcasts

import (
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

func normalizeSearch(s string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(cases.Fold().String(s)) {
		if !unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// SearchMatches reports whether every query term appears in the title,
// description or host names, ignoring case and diacritics.
func SearchMatches(query, title string, description *string, hosts []Person) bool {
	fields := []string{title}
	if description != nil {
		fields = append(fields, *description)
	}
	for _, h := range hosts {
		fields = append(fields, h.Name)
	}
	prose := normalizeSearch(strings.Join(fields, " "))
	for _, term := range strings.Fields(normalizeSearch(query)) {
		if !strings.Contains(prose, term) {
			return false
		}
	}
	return true
}
