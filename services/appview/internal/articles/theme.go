package articles

import (
	"fmt"
	"math"
	"strings"
)

// embedTheme carries normalized publication colors and optional typography hints
// extracted from a site.standard.publication record (basicTheme plus supported
// host theme extensions such as Leaflet, Pckt, and Offprint).
type embedTheme struct {
	Background       string `json:"background,omitempty"`
	Foreground       string `json:"foreground,omitempty"`
	Accent           string `json:"accent,omitempty"`
	AccentForeground string `json:"accentForeground,omitempty"`
	HeadingFont      string `json:"headingFont,omitempty"`
	BodyFont         string `json:"bodyFont,omitempty"`
}

func (t embedTheme) empty() bool {
	return t.Background == "" && t.Foreground == "" && t.Accent == "" &&
		t.AccentForeground == "" && t.HeadingFont == "" && t.BodyFont == ""
}

// publicationTheme extracts normalized colors from basicTheme (falling back to
// host-specific color fields when basicTheme is absent) and optional font names
// from supported host theme extensions (Leaflet, Pckt, Offprint).
func publicationTheme(record map[string]any) *embedTheme {
	if record == nil {
		return nil
	}
	var out embedTheme

	if basic, ok := record["basicTheme"].(map[string]any); ok {
		out.Background = extractHexColor(basic["background"])
		out.Foreground = extractHexColor(basic["foreground"])
		out.Accent = extractHexColor(basic["accent"])
		out.AccentForeground = extractHexColor(basic["accentForeground"])
	}

	if hostTheme, ok := record["theme"].(map[string]any); ok {
		// Leaflet & Offprint style headingFont / bodyFont fields.
		out.HeadingFont = sanitizeFontName(hostTheme["headingFont"])
		if out.HeadingFont == "" {
			out.HeadingFont = sanitizeFontName(hostTheme["titleFont"])
		}
		out.BodyFont = sanitizeFontName(hostTheme["bodyFont"])

		// Pckt (blog.pckt.theme) and single-font themes declare a single font field.
		if single := sanitizeFontName(hostTheme["font"]); single != "" {
			if out.HeadingFont == "" {
				out.HeadingFont = single
			}
			if out.BodyFont == "" {
				out.BodyFont = single
			}
		}

		// Nested typography object fallback (e.g. Offprint extensions).
		if typo, ok := hostTheme["typography"].(map[string]any); ok {
			if out.HeadingFont == "" {
				out.HeadingFont = sanitizeFontName(typo["headingFont"])
			}
			if out.BodyFont == "" {
				out.BodyFont = sanitizeFontName(typo["bodyFont"])
			}
			if single := sanitizeFontName(typo["font"]); single != "" {
				if out.HeadingFont == "" {
					out.HeadingFont = single
				}
				if out.BodyFont == "" {
					out.BodyFont = single
				}
			}
		}

		// Color fallbacks when basicTheme was not populated.
		if out.Background == "" {
			out.Background = extractHexColor(hostTheme["backgroundColor"])
		}
		if out.Foreground == "" {
			out.Foreground = extractHexColor(hostTheme["primary"])
		}
		if out.Accent == "" {
			out.Accent = extractHexColor(hostTheme["accentBackground"])
		}
		if out.AccentForeground == "" {
			out.AccentForeground = extractHexColor(hostTheme["accentText"])
		}
		if light, ok := hostTheme["light"].(map[string]any); ok {
			if out.Background == "" {
				out.Background = extractHexColor(light["background"])
			}
			if out.Foreground == "" {
				out.Foreground = extractHexColor(light["text"])
			}
			if out.Accent == "" {
				out.Accent = extractHexColor(light["accent"])
			}
		}
	}

	if out.empty() {
		return nil
	}
	return &out
}

func extractHexColor(raw any) string {
	switch value := raw.(type) {
	case string:
		return normalizeHexString(value)
	case map[string]any:
		if hex, ok := value["hex"].(string); ok {
			return normalizeHexString(hex)
		}
		r, rOK := rgbChannel(value["r"])
		g, gOK := rgbChannel(value["g"])
		b, bOK := rgbChannel(value["b"])
		if rOK && gOK && bOK {
			return fmt.Sprintf("#%02x%02x%02x", r, g, b)
		}
	}
	return ""
}

func rgbChannel(raw any) (int, bool) {
	switch n := raw.(type) {
	case int:
		if n >= 0 && n <= 255 {
			return n, true
		}
	case int64:
		if n >= 0 && n <= 255 {
			return int(n), true
		}
	case float64:
		if !math.IsNaN(n) && !math.IsInf(n, 0) && math.Trunc(n) == n && n >= 0 && n <= 255 {
			return int(n), true
		}
	}
	return 0, false
}

func normalizeHexString(raw string) string {
	s := strings.TrimSpace(raw)
	if !strings.HasPrefix(s, "#") {
		return ""
	}
	hex := s[1:]
	if len(hex) == 3 {
		hex = string([]byte{hex[0], hex[0], hex[1], hex[1], hex[2], hex[2]})
	}
	if len(hex) != 6 {
		return ""
	}
	var out [6]byte
	for i := range 6 {
		c := hex[i]
		switch {
		case c >= '0' && c <= '9', c >= 'a' && c <= 'f':
			out[i] = c
		case c >= 'A' && c <= 'F':
			out[i] = c + ('a' - 'A')
		default:
			return ""
		}
	}
	return "#" + string(out[:])
}

func sanitizeFontName(raw any) string {
	s, ok := raw.(string)
	if !ok {
		return ""
	}
	s = strings.TrimSpace(s)
	if s == "" || len(s) > 100 {
		return ""
	}
	for i := range len(s) {
		c := s[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == ' ' || c == '-' || c == '_'
		if !valid {
			return ""
		}
	}
	return s
}
