package podcasts

import (
	"encoding/json"
	"math"
	"net/url"
	"sort"
	"strings"
)

func safeURL(s *string) *string {
	if s != nil && PrivateURLAllowed(*s) {
		return s
	}
	return nil
}
func prefix(s string, n int) string {
	for index := range s {
		if n == 0 {
			return s[:index]
		}
		n--
	}
	return s
}
func rowString(row map[string]any, keys ...string) *string {
	for _, k := range keys {
		if v, ok := row[k]; ok {
			s, ok := v.(string)
			if ok {
				return &s
			}
			return nil
		}
	}
	return nil
}

// Resolve relative publisher assets without copying a feed's query into chapter URLs.
func chapterURL(base *url.URL, raw *string) *string {
	if raw == nil {
		return nil
	}
	ref, err := url.Parse(strings.TrimSpace(*raw))
	if err != nil {
		return nil
	}
	if !ref.IsAbs() {
		if base == nil || (ref.Host == "" && ref.Path == "") {
			return nil
		}
		ref = base.ResolveReference(ref)
	}
	return safeURL(pointer(ref.String()))
}

func ParseChapters(data []byte, duration *float64) []Chapter {
	return parseChapterDocument(data, duration, nil)
}

func parseChapterDocument(data []byte, duration *float64, base *url.URL) []Chapter {
	var value any
	if json.Unmarshal(data, &value) != nil {
		return []Chapter{}
	}
	if object, ok := value.(map[string]any); ok {
		value = object["chapters"]
	}
	rows, _ := value.([]any)
	return chapterRows(rows, duration, base)
}
func ChapterRows(rows []any, duration *float64) []Chapter {
	return chapterRows(rows, duration, nil)
}

func chapterRows(rows []any, duration *float64, base *url.URL) []Chapter {
	result := []Chapter{}
	for i, v := range rows {
		if i >= 1000 {
			break
		}
		row, ok := v.(map[string]any)
		if !ok {
			continue
		}
		if toc, ok := row["toc"].(bool); ok && !toc {
			continue
		}
		var raw any
		for _, key := range []string{"startSeconds", "startTime", "start"} {
			if v, ok := row[key]; ok {
				raw = v
				break
			}
		}
		start, ok := raw.(float64)
		if !ok || math.IsNaN(start) || math.IsInf(start, 0) || start < 0 || duration != nil && !(start < *duration) {
			continue
		}
		title := "Chapter"
		if s := rowString(row, "title"); s != nil {
			title = *s
		}
		result = append(result, Chapter{StartSeconds: start, Title: prefix(title, 512), ArtworkURL: chapterURL(base, rowString(row, "artworkUrl", "img", "image", "imageUrl")), URL: chapterURL(base, rowString(row, "url", "href"))})
	}
	sort.SliceStable(result, func(i, j int) bool { return result[i].StartSeconds < result[j].StartSeconds })
	return result
}
func PeopleRows(rows []any) []Person {
	result := []Person{}
	for i, v := range rows {
		if i >= 100 {
			break
		}
		row, ok := v.(map[string]any)
		if !ok {
			continue
		}
		name := rowString(row, "name")
		if name == nil || strings.TrimSpace(*name) == "" {
			continue
		}
		role := "host"
		if s := rowString(row, "role"); s != nil {
			role = *s
		}
		switch strings.ToLower(role) {
		case "host", "co-host", "cohost":
		default:
			continue
		}
		result = append(result, Person{Name: prefix(*name, 128), Role: pointer(role), ImageURL: safeURL(rowString(row, "imageUrl", "img", "image")), URL: safeURL(rowString(row, "url", "href"))})
	}
	return result
}
