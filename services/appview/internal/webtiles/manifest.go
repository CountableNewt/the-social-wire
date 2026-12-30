package webtiles

import (
	"fmt"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
)

// TileMetadata is the validated, thin-client response returned by
// app.thesocialwire.tile.getTile.
type TileMetadata struct {
	URI             string         `json:"uri"`
	DID             string         `json:"did"`
	RKey            string         `json:"rkey"`
	CID             string         `json:"cid,omitempty"`
	ManifestCID     string         `json:"manifestCid,omitempty"`
	Name            string         `json:"name"`
	ShortName       string         `json:"shortName,omitempty"`
	Description     string         `json:"description,omitempty"`
	Categories      []string       `json:"categories,omitempty"`
	ThemeColor      string         `json:"themeColor,omitempty"`
	BackgroundColor string         `json:"backgroundColor,omitempty"`
	Sizing          *TileSizing    `json:"sizing,omitempty"`
	Icon            *TileMedia     `json:"icon,omitempty"`
	Screenshot      *TileMedia     `json:"screenshot,omitempty"`
	Resources       []TileResource `json:"resources"`
	TotalSize       int64          `json:"totalSize"`
	FallbackURL     string         `json:"fallbackUrl"`
}

// TileSizing captures validated manifest sizing hints (tp-size).
type TileSizing struct {
	Width     *int   `json:"width,omitempty"`
	Height    *int   `json:"height,omitempty"`
	MinWidth  *int   `json:"minWidth,omitempty"`
	MinHeight *int   `json:"minHeight,omitempty"`
	MaxWidth  *int   `json:"maxWidth,omitempty"`
	MaxHeight *int   `json:"maxHeight,omitempty"`
	Fit       string `json:"fit,omitempty"`
}

// TileMedia identifies a validated icon or screenshot resource in the tile.
type TileMedia struct {
	Path        string `json:"path"`
	CID         string `json:"cid"`
	ContentType string `json:"contentType"`
	Sizes       string `json:"sizes,omitempty"`
	Label       string `json:"label,omitempty"`
}

// TileResource describes one content-addressed resource inside a Web Tile.
type TileResource struct {
	Path        string            `json:"path"`
	CID         string            `json:"cid"`
	Size        int64             `json:"size"`
	ContentType string            `json:"contentType"`
	Headers     map[string]string `json:"headers,omitempty"`
}

var cssColorPattern = regexp.MustCompile(`^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|oklch)\([0-9a-zA-Z.,%/\s+-]{1,64}\)|[a-zA-Z]{3,24})$`)

// ParseManifestRecord validates an ing.dasl.masl record returned from a PDS.
func ParseManifestRecord(did, rkey, recordCID string, value map[string]any) (TileMetadata, error) {
	if value == nil {
		return TileMetadata{}, ErrInvalidTile
	}
	if typ, ok := value["$type"].(string); ok && typ != "" && typ != CollectionNSID {
		return TileMetadata{}, ErrInvalidTile
	}

	manifestMap, ok := value["tile"].(map[string]any)
	if !ok {
		return TileMetadata{}, ErrInvalidTile
	}

	name := trimMax(stringField(manifestMap, "name"), 200)
	if name == "" {
		return TileMetadata{}, ErrInvalidTile
	}

	rawResources, ok := manifestMap["resources"].(map[string]any)
	if !ok || len(rawResources) == 0 || len(rawResources) > MaxResourceCount {
		return TileMetadata{}, ErrInvalidTile
	}

	resources := make([]TileResource, 0, len(rawResources))
	byPath := make(map[string]TileResource, len(rawResources))
	var totalSize int64
	hasRoot := false

	for resPath, rawEntry := range rawResources {
		if !ValidateResourcePath(resPath) {
			return TileMetadata{}, fmt.Errorf("%w: invalid resource path", ErrInvalidTile)
		}
		entry, ok := rawEntry.(map[string]any)
		if !ok {
			return TileMetadata{}, fmt.Errorf("%w: invalid resource entry", ErrInvalidTile)
		}
		cidStr, size, err := parseResourceSource(entry["src"])
		if err != nil {
			return TileMetadata{}, err
		}
		if size > MaxResourceSizeBytes {
			return TileMetadata{}, fmt.Errorf("%w: resource exceeds limit", ErrInvalidTile)
		}
		totalSize += size
		if totalSize > MaxTileTotalSizeBytes {
			return TileMetadata{}, fmt.Errorf("%w: tile exceeds total size limit", ErrInvalidTile)
		}

		headers := extractResourceHeaders(entry)
		contentType := headers["content-type"]
		if contentType == "" {
			contentType = inferContentType(resPath)
			headers["content-type"] = contentType
		}

		res := TileResource{
			Path:        resPath,
			CID:         cidStr,
			Size:        size,
			ContentType: contentType,
			Headers:     headers,
		}
		resources = append(resources, res)
		byPath[resPath] = res
		if resPath == "/" {
			hasRoot = true
		}
	}
	if !hasRoot {
		return TileMetadata{}, fmt.Errorf("%w: missing root resource", ErrInvalidTile)
	}

	sort.Slice(resources, func(i, j int) bool { return resources[i].Path < resources[j].Path })

	manifestCID := ""
	if rawCID := strings.TrimSpace(stringField(value, "cid")); rawCID != "" {
		if parsed, err := ParseCIDv1SHA256(rawCID); err == nil {
			manifestCID = parsed.Canonical
		}
	}

	meta := TileMetadata{
		URI:             "at://" + did + "/" + CollectionNSID + "/" + rkey,
		DID:             did,
		RKey:            rkey,
		CID:             strings.TrimSpace(recordCID),
		ManifestCID:     manifestCID,
		Name:            name,
		ShortName:       trimMax(stringField(manifestMap, "short_name"), 100),
		Description:     trimMax(stringField(manifestMap, "description"), 600),
		Categories:      parseCategories(manifestMap["categories"]),
		ThemeColor:      parseCSSColor(stringField(manifestMap, "theme_color")),
		BackgroundColor: parseCSSColor(stringField(manifestMap, "background_color")),
		Sizing:          parseSizing(manifestMap["sizing"]),
		Icon:            pickPreviewMedia(manifestMap["icons"], byPath),
		Screenshot:      pickPreviewMedia(manifestMap["screenshots"], byPath),
		Resources:       resources,
		TotalSize:       totalSize,
		FallbackURL:     "https://appmosphe.re/@" + url.PathEscape(did) + "/" + url.PathEscape(rkey),
	}
	return meta, nil
}

func parseResourceSource(raw any) (string, int64, error) {
	src, ok := raw.(map[string]any)
	if !ok {
		return "", 0, ErrInvalidTile
	}
	// Standard AT Protocol blob ref: { "$type": "blob", "ref": { "$link": "bafkrei..." }, "size": 123 }
	var cidStr string
	if ref, ok := src["ref"].(map[string]any); ok {
		cidStr = stringField(ref, "$link")
	} else if link := stringField(src, "$link"); link != "" {
		cidStr = link
	}
	parsedCID, err := ParseCIDv1SHA256(cidStr)
	if err != nil {
		return "", 0, ErrInvalidTile
	}
	size, ok := int64Field(src, "size")
	if !ok || size < 0 {
		size = 0
	}
	return parsedCID.Canonical, size, nil
}

func extractResourceHeaders(entry map[string]any) map[string]string {
	headers := make(map[string]string)
	for key, val := range entry {
		lower := strings.ToLower(strings.TrimSpace(key))
		if lower == "src" || !allowedResourceHeaders[lower] {
			continue
		}
		str, ok := val.(string)
		if !ok {
			continue
		}
		clean, ok := sanitizeHeaderValue(str)
		if !ok {
			continue
		}
		headers[lower] = clean
	}
	return headers
}

func parseCategories(raw any) []string {
	list, ok := raw.([]any)
	if !ok || len(list) == 0 {
		return nil
	}
	seen := make(map[string]bool)
	out := make([]string, 0, min(len(list), 8))
	for _, item := range list {
		str, ok := item.(string)
		if !ok {
			continue
		}
		clean := trimMax(str, 48)
		if clean == "" || seen[strings.ToLower(clean)] {
			continue
		}
		seen[strings.ToLower(clean)] = true
		out = append(out, clean)
		if len(out) >= 8 {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func parseCSSColor(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !cssColorPattern.MatchString(trimmed) {
		return ""
	}
	return trimmed
}

func parseSizing(raw any) *TileSizing {
	obj, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	s := &TileSizing{
		Width:     positiveDim(obj, "width"),
		Height:    positiveDim(obj, "height"),
		MinWidth:  positiveDim(obj, "minWidth"),
		MinHeight: positiveDim(obj, "minHeight"),
		MaxWidth:  positiveDim(obj, "maxWidth"),
		MaxHeight: positiveDim(obj, "maxHeight"),
	}
	switch strings.ToLower(strings.TrimSpace(stringField(obj, "fit"))) {
	case "none", "width", "height", "both":
		s.Fit = strings.ToLower(strings.TrimSpace(stringField(obj, "fit")))
	}
	if s.Width == nil && s.Height == nil && s.MinWidth == nil && s.MinHeight == nil &&
		s.MaxWidth == nil && s.MaxHeight == nil && s.Fit == "" {
		return nil
	}
	return s
}

func positiveDim(obj map[string]any, key string) *int {
	v, ok := int64Field(obj, key)
	if !ok || v < 1 || v > 4096 {
		return nil
	}
	n := int(v)
	return &n
}

func pickPreviewMedia(raw any, byPath map[string]TileResource) *TileMedia {
	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	for _, item := range items {
		obj, ok := item.(map[string]any)
		if !ok {
			continue
		}
		srcPath := strings.TrimSpace(stringField(obj, "src"))
		res, exists := byPath[srcPath]
		if !exists || !isPreviewImageType(res.ContentType) {
			continue
		}
		return &TileMedia{
			Path:        res.Path,
			CID:         res.CID,
			ContentType: res.ContentType,
			Sizes:       trimMax(stringField(obj, "sizes"), 64),
			Label:       trimMax(stringField(obj, "label"), 200),
		}
	}
	return nil
}

func stringField(m map[string]any, key string) string {
	val, _ := m[key].(string)
	return val
}

func int64Field(m map[string]any, key string) (int64, bool) {
	raw, ok := m[key]
	if !ok || raw == nil {
		return 0, false
	}
	switch v := raw.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Trunc(v) != v {
			return 0, false
		}
		return int64(v), true
	case int64:
		return v, true
	case int:
		return int64(v), true
	default:
		return 0, false
	}
}

func trimMax(s string, maxLen int) string {
	trimmed := strings.TrimSpace(s)
	if len(trimmed) <= maxLen {
		return trimmed
	}
	// Trim on rune boundary.
	runes := []rune(trimmed)
	if len(runes) <= maxLen {
		return trimmed
	}
	return string(runes[:maxLen])
}
