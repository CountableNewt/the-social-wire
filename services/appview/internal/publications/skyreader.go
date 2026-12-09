package publications

import (
	"context"
	"encoding/base64"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
)

type SkyreaderGroup struct {
	ID             string   `json:"id"`
	Title          string   `json:"title"`
	PublicationIDs []string `json:"publicationIds"`
}
type SkyreaderList struct {
	SkyreaderGroup
	Categories []SkyreaderGroup `json:"categories"`
}

// Public and private copies are separate owner-editable records even when they
// select the same feed. Prefer public display metadata, then the Skyreader Space.
func sourceRank(uri string) int {
	if strings.HasPrefix(uri, "at://") {
		return 0
	}
	if strings.Contains(uri, "/"+personalspace.SkyreaderSubscriptions+"/self/") {
		return 1
	}
	return 2
}

func mergeRSSRow(current, next Row) Row {
	if current.PublicationID == "" {
		return next
	}
	categories := slices.Concat(current.SubscriptionCategories, next.SubscriptionCategories)
	for _, c := range []string{current.SubscriptionCategory, next.SubscriptionCategory} {
		if c != "" {
			categories = append(categories, c)
		}
	}
	sort.Strings(categories)
	categories = slices.Compact(categories)
	refs := slices.Concat(current.SubscriptionRecordURIs, next.SubscriptionRecordURIs)
	if len(current.SubscriptionRecordURIs) == 0 {
		refs = append(refs, current.SubscriptionPublicationID)
	}
	sort.Strings(refs)
	refs = slices.Compact(refs)
	if sourceRank(next.SubscriptionPublicationID) < sourceRank(current.SubscriptionPublicationID) ||
		(sourceRank(next.SubscriptionPublicationID) == sourceRank(current.SubscriptionPublicationID) && next.SubscriptionPublicationID < current.SubscriptionPublicationID) {
		current = next
	}
	current.SubscriptionRecordURIs = refs
	current.SubscriptionCategories = categories
	return current
}

func (s *Sidebar) buildSkyreaderLists(existing bool) {
	root := SkyreaderList{SkyreaderGroup: SkyreaderGroup{ID: "skyreader:" + s.ViewerDID, Title: "Skyreader", PublicationIDs: []string{}}, Categories: []SkyreaderGroup{}}
	groups := map[string][]string{}
	for _, r := range s.AllRows {
		if r.AuthorDID != atproto.RSSAuthorDID {
			continue
		}
		root.PublicationIDs = append(root.PublicationIDs, r.PublicationID)
		categories := r.SubscriptionCategories
		if len(categories) == 0 && r.SubscriptionCategory != "" {
			categories = []string{r.SubscriptionCategory}
		}
		for _, category := range categories {
			groups[category] = append(groups[category], r.PublicationID)
		}
	}
	s.SkyreaderLists = []SkyreaderList{}
	if len(root.PublicationIDs) == 0 && !existing {
		return
	}
	for category, ids := range groups {
		root.Categories = append(root.Categories, SkyreaderGroup{ID: root.ID + "/category/" + base64.RawURLEncoding.EncodeToString([]byte(category)), Title: category, PublicationIDs: ids})
	}
	sort.Slice(root.Categories, func(i, j int) bool { return root.Categories[i].Title < root.Categories[j].Title })
	s.SkyreaderLists = append(s.SkyreaderLists, root)
}

func (s *Sidebar) SkyreaderRows(id string) ([]Row, bool) {
	for _, list := range s.SkyreaderLists {
		for _, group := range append(slices.Clone(list.Categories), list.SkyreaderGroup) {
			if group.ID != id {
				continue
			}
			ids := map[string]bool{}
			for _, id := range group.PublicationIDs {
				ids[id] = true
			}
			rows := []Row{}
			for _, row := range s.AllRows {
				if ids[row.PublicationID] {
					rows = append(rows, row)
				}
			}
			return rows, true
		}
	}
	return nil, false
}

// PrivateRSSRows converts private Skyreader subscription records into deduplicated
// RSS publication rows without loading or rediscovering the full sidebar.
func PrivateRSSRows(records []atproto.RepoRecord) []Row {
	if len(records) == 0 {
		return nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	rows := map[string]Row{}
	for _, record := range records {
		if row, ok := rssRow(record, now); ok {
			rows[row.PublicationID] = mergeRSSRow(rows[row.PublicationID], row)
		}
	}
	out := make([]Row, 0, len(rows))
	for _, row := range rows {
		out = append(out, row)
	}
	return out
}

// Overlay external private records only after reading or persisting the base
// sidebar. These source URIs, folder names and memberships never enter its SQL
// projection, the polling queue or the public list catalog.
func withSkyreader(ctx context.Context, s *Sidebar) (*Sidebar, error) {
	records, err := personalspace.PrivateSubscriptionRecords(ctx, s.ViewerDID)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		s.buildSkyreaderLists(personalspace.SkyreaderExists(ctx, s.ViewerDID))
		return s, nil
	}
	rows := map[string]Row{}
	memberships := map[string]bool{}
	for _, r := range s.AllRows {
		rows[r.PublicationID] = r
	}
	for _, r := range s.UnfolderedRows {
		memberships[r.PublicationID] = true
	}
	for _, section := range s.FolderSections {
		for _, r := range section.Publications {
			memberships[r.PublicationID] = true
		}
	}
	for _, record := range records {
		if row, ok := rssRow(record, s.RefreshedAt); ok {
			rows[row.PublicationID] = mergeRSSRow(rows[row.PublicationID], row)
			memberships[row.PublicationID] = true
		}
	}
	folders := make([]atproto.RepoRecord, 0, len(s.Folders))
	folderByName := map[string]string{}
	for _, folder := range s.Folders {
		folders = append(folders, atproto.RepoRecord{URI: folder.URI, Value: folder.Value})
		name := str(folder.Value, "name")
		if _, duplicate := folderByName[name]; duplicate {
			folderByName[name] = ""
		} else {
			folderByName[name] = folder.URI
		}
	}
	prefs := make([]atproto.RepoRecord, 0, len(s.Prefs))
	explicit := map[string]bool{}
	for _, pref := range s.Prefs {
		prefs = append(prefs, atproto.RepoRecord{URI: pref.URI, Value: pref.Value})
		explicit[pref.PublicationID] = true
	}
	// Category assignments affect only presentation and never synthesize a PDS preference.
	display := newSidebar(s.ViewerDID)
	display.Storage = s.Storage
	display.IncludesPublicConfiguration = s.IncludesPublicConfiguration
	display.RefreshedAt = s.RefreshedAt
	display.UnreadCounts = s.UnreadCounts
	for id, row := range rows {
		if explicit[id] || row.SubscriptionCategory == "" || !strings.HasPrefix(row.SubscriptionPublicationID, "at:space/") {
			continue
		}
		if uri := folderByName[row.SubscriptionCategory]; uri != "" {
			prefs = append(prefs, atproto.RepoRecord{Value: map[string]any{"publicationId": id, "folderId": uri}})
		}
	}
	assembleSidebar(display, rows, memberships, folders, prefs)
	display.Prefs = s.Prefs
	display.buildSkyreaderLists(personalspace.SkyreaderExists(ctx, s.ViewerDID))
	return display, nil
}
