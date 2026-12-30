package reader

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

func pdsStatus(ctx context.Context, db rowsQueryer, viewer string) (readstate.Status, error) {
	status := readstate.Status{Authority: readstate.AuthorityAppView, MigrationState: readstate.MigrationNotStarted, ProjectionReady: true}
	var manifest *string
	err := db.QueryRowContext(ctx, `SELECT legacy_revision,manifest,manifest_cid,projection_ready
		FROM appview_pds_read_state_authority WHERE viewer_did=?`, viewer).
		Scan(&status.LegacyRevision, &manifest, &status.ManifestCID, &status.ProjectionReady)
	if errors.Is(err, sql.ErrNoRows) {
		return status, nil
	}
	if err != nil {
		return status, err
	}
	return decodeStatusManifest(status, manifest, viewer)
}

func decodeStatusManifest(status readstate.Status, manifest *string, viewer string) (readstate.Status, error) {
	if status.ManifestCID != nil {
		status.Authority = readstate.AuthorityPDS
		status.MigrationState = readstate.MigrationVerified
	}
	if manifest != nil {
		var location struct {
			Storage  string `json:"storage"`
			SpaceURI string `json:"spaceUri"`
		}
		if json.Unmarshal([]byte(*manifest), &location) == nil && location.Storage == "space" {
			if location.SpaceURI != "at:space/"+viewer+"/app.thesocialwire.personal/self" {
				return status, readstate.ErrInvalidReference
			}
			status.Storage, status.SpaceURI = "space", location.SpaceURI
			return status, nil
		}
		parsed, err := readstate.DecodeManifest([]byte(*manifest))
		if err != nil {
			return status, err
		}
		status.Manifest = &parsed
	}
	return status, nil
}

func (s *service) readStateStatus(w http.ResponseWriter, r *http.Request) error {
	viewer := reqctx.ViewerDID(r.Context())
	status, err := pdsStatusFromPool(r.Context(), s.db.Reader(), viewer)
	if err != nil {
		logDatabaseFailure(r.Context(), "read-state-status", err)
		return err
	}
	s.reconcileForRequest(r.Context(), viewer, status)
	return pdsJSON(w, status)
}

func pdsJSON(w http.ResponseWriter, body any) error {
	w.Header().Set("Cache-Control", "no-store")
	return httpx.OK(w, body)
}

const legacyReadStateCTE = retainedLegacyFloors + `, baseline AS (
	SELECT 0 AS phase, f.publication_id AS key, f.updated_at AS acted_at,
		f.read_floor_at AS boundary_at, f.read_floor_uri AS boundary_uri, ps.author_did, ps.scope_keys
	FROM retained_floors f LEFT JOIN appview_publication_scopes ps
		ON ps.viewer_did=f.viewer_did AND ps.publication_id=f.publication_id
	UNION ALL SELECT 1,subject_uri,created_at,NULL,NULL,NULL,NULL FROM appview_unread_overrides WHERE viewer_did=?
	UNION ALL SELECT 2,subject_uri,created_at,NULL,NULL,NULL,NULL FROM read_marks WHERE viewer_did=?
)`

func legacyRows(ctx context.Context, db rowsQueryer, viewer string, limit, offset int) ([]readstate.LegacyRow, error) {
	rows, err := db.QueryContext(ctx, orderedLegacyRows+" LIMIT ? OFFSET ?", viewer, viewer, viewer, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	page := []readstate.LegacyRow{}
	for rows.Next() {
		row, err := scanLegacyRow(rows)
		if err != nil {
			return nil, err
		}
		page = append(page, row)
	}
	return page, rows.Err()
}

const orderedLegacyRows = legacyReadStateCTE + `SELECT phase,key,acted_at,boundary_at,boundary_uri,author_did,scope_keys
		FROM baseline ORDER BY phase,key COLLATE BINARY`

func scanLegacyRow(rows *sql.Rows) (readstate.LegacyRow, error) {
	var row readstate.LegacyRow
	var phase int
	var key string
	var at, entry, author, rawKeys *string
	if err := rows.Scan(&phase, &key, &row.ActedAt, &at, &entry, &author, &rawKeys); err != nil {
		return row, err
	}
	switch phase {
	case 0:
		if at == nil {
			return row, migrationError("legacyScopeUnavailable")
		}
		var scope readstate.Scope
		if author == nil || rawKeys == nil {
			var ok bool
			if scope, ok = legacyScopeFromID(key); !ok {
				return row, migrationError("legacyScopeUnavailable")
			}
		} else {
			scope = readstate.Scope{PublicationID: key, AuthorDID: *author}
			if err := json.Unmarshal([]byte(*rawKeys), &scope.PublicationSiteKeys); err != nil {
				return row, err
			}
			slices.Sort(scope.PublicationSiteKeys)
		}
		row.Kind = readstate.LegacyBoundary
		row.Boundary = &readstate.Boundary{
			Scope:     scope,
			CreatedAt: *at, EntryID: entry,
		}
	case 1:
		row.Kind = readstate.LegacyUnread
		row.SubjectURI = &key
	default:
		row.Kind = readstate.LegacyRead
		row.SubjectURI = &key
	}
	return row, nil
}

func migrationError(reason string) error {
	message := "Read-state migration could not be confirmed: " + reason
	switch reason {
	case "alreadyMigrated":
		return httpx.Named(http.StatusConflict, "ReadStateAlreadyMigrated", message)
	case "revisionChanged":
		return httpx.Named(http.StatusConflict, "ReadStateRevisionChanged", message)
	case "legacyScopeUnavailable":
		return httpx.Named(http.StatusConflict, "ReadStateLegacyScopeUnavailable", message)
	default:
		return httpx.Errorf(http.StatusConflict, message)
	}
}

func (s *service) exportReadState(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Cursor                 *string `json:"cursor"`
		ExpectedLegacyRevision *int64  `json:"expectedLegacyRevision"`
		Limit                  *int    `json:"limit"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	limit, offset := 100, 0
	if body.Limit != nil {
		limit = min(max(*body.Limit, 1), 500)
	}
	if body.Cursor != nil {
		value, err := base64.StdEncoding.DecodeString(*body.Cursor)
		offset, _ = strconv.Atoi(string(value))
		if err != nil || offset < 0 || strconv.Itoa(offset) != string(value) || body.ExpectedLegacyRevision == nil {
			return httpx.Errorf(http.StatusBadRequest, "Read-state migration could not be confirmed: invalidCursor")
		}
	}
	ctx := r.Context()
	viewer := reqctx.ViewerDID(ctx)
	var result readstate.ExportPage
	err := s.db.Read(ctx, func(tx *sql.Tx) error {
		status, err := pdsStatus(ctx, tx, viewer)
		if err != nil {
			return err
		}
		if status.Authority != readstate.AuthorityAppView {
			return migrationError("alreadyMigrated")
		}
		if body.ExpectedLegacyRevision != nil && *body.ExpectedLegacyRevision != status.LegacyRevision {
			return migrationError("revisionChanged")
		}
		page, err := legacyRows(ctx, tx, viewer, limit+1, offset)
		if err != nil {
			return err
		}
		if len(page) == 0 && offset != 0 {
			var total int
			if err := tx.QueryRowContext(ctx, legacyReadStateCTE+"SELECT count(*) FROM baseline", viewer, viewer, viewer).Scan(&total); err != nil {
				return err
			}
			if offset > total {
				return httpx.Errorf(http.StatusBadRequest, "Read-state migration could not be confirmed: invalidCursor")
			}
		}
		result = readstate.ExportPage{LegacyRevision: status.LegacyRevision, Rows: page}
		if len(page) > limit {
			cursor := base64.StdEncoding.EncodeToString([]byte(strconv.Itoa(offset + limit)))
			result.Cursor, result.Rows = &cursor, page[:limit]
		}
		return nil
	})
	if err != nil {
		return err
	}
	return pdsJSON(w, result)
}

const maxPreparedPublications = 5000

type preparedSelection struct {
	State              readstate.OperationState     `json:"state,omitempty"`
	ActedAt            string                       `json:"actedAt"`
	Selection          readstate.Selection          `json:"selection"`
	Boundaries         *[]readstate.Boundary        `json:"boundaries,omitempty"`
	SubjectURIs        *[]string                    `json:"subjectUris,omitempty"`
	Calendar           *readstate.CalendarSelection `json:"calendar,omitempty"`
	LegacyRevision     int64                        `json:"legacyRevision"`
	ManifestCID        *string                      `json:"manifestCid,omitempty"`
	PreviewSubjectURIs *[]string                    `json:"previewSubjectUris,omitempty"`
}

func (s *service) prepareReadState(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		State json.RawMessage `json:"state"`
		Scope struct {
			bulkScope
			PublicationIDs []string `json:"publicationIds"`
		} `json:"scope"`
		Before        *string   `json:"before"`
		TimeZone      *string   `json:"timeZone"`
		ReferenceDate *string   `json:"referenceDate"`
		Preview       *[]string `json:"previewSubjectUris"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	var state readstate.OperationState
	if body.State != nil && (json.Unmarshal(body.State, &state) != nil || (state != readstate.StateRead && state != readstate.StateUnread)) {
		return httpx.Errorf(http.StatusBadRequest, "Invalid read state")
	}
	unread := state == readstate.StateUnread
	if unread && (body.Before != nil || body.TimeZone != nil || body.ReferenceDate != nil) {
		return httpx.Errorf(http.StatusBadRequest, "Unread does not support calendar selection")
	}
	ids := body.Scope.PublicationIDs
	if body.Scope.Kind == "publications" {
		if !unread || body.Scope.PublicationID != "" || body.Scope.FolderRKey != "" || len(ids) == 0 || len(ids) > maxPreparedPublications || slices.ContainsFunc(ids, func(id string) bool { return strings.TrimSpace(id) == "" }) {
			return httpx.Errorf(http.StatusBadRequest, "Unread publications scope requires 1 to 5000 publication IDs")
		}
	} else if ids != nil {
		return httpx.Errorf(http.StatusBadRequest, "Unexpected publicationIds")
	} else if err := validateBulkScope(body.Scope.bulkScope); err != nil {
		return err
	}
	if body.Preview != nil && (len(*body.Preview) > 1000 || slices.ContainsFunc(*body.Preview, func(uri string) bool {
		return strings.TrimSpace(uri) == "" || len(uri) > 2048
	})) {
		return httpx.Errorf(http.StatusBadRequest, "Preview supports at most 1000 cached subject IDs")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	auth := reqctx.AuthFrom(ctx)
	requested, private, err := s.selectionSources(ctx, auth, body.Scope.bulkScope, ids, unread)
	if err != nil {
		return err
	}
	now := time.Now()
	actedAt := readAgeTimestamp(now)
	var result preparedSelection
	setFeedPhase(ctx, "db")
	err = s.db.Read(ctx, func(tx *sql.Tx) error {
		status, err := pdsStatus(ctx, tx, auth.DID)
		if err != nil {
			return err
		}
		if !status.ProjectionReady {
			return httpx.Named(http.StatusServiceUnavailable, "ReadStateNotReady", "Read state is syncing. Please retry shortly.")
		}
		result = preparedSelection{ActedAt: actedAt, LegacyRevision: status.LegacyRevision, ManifestCID: status.ManifestCID}
		if unread {
			result.State = readstate.StateUnread
		}
		exactPrivate := unread && len(private) > 0
		if !unread && len(private) > 0 {
			if err := privateReadStates(ctx, tx, auth.DID, private); err != nil {
				return err
			}
			for _, article := range private {
				if !article.item.IsRead {
					exactPrivate = true
					break
				}
			}
		}
		if body.Before != nil || exactPrivate {
			var cutoff time.Time
			var calendar *readstate.CalendarSelection
			if body.Before != nil {
				cutoff, err = time.Parse(time.RFC3339Nano, *body.Before)
				if err != nil || cutoff.After(now) {
					return httpx.Errorf(http.StatusBadRequest, "before must be an ISO 8601 timestamp at or before now")
				}
				if body.TimeZone == nil || body.ReferenceDate == nil {
					return httpx.Errorf(http.StatusBadRequest, "Age selection requires timeZone and referenceDate")
				}
				calendar = &readstate.CalendarSelection{Cutoff: readAgeTimestamp(cutoff), TimeZone: *body.TimeZone, ReferenceDate: *body.ReferenceDate}
				if err := readstate.ValidateOperation(readstate.NewExactOperation("calendar-validation", 1, readstate.StateRead,
					actedAt, []string{"validation"}, calendar)); err != nil {
					return httpx.Errorf(http.StatusBadRequest, "Invalid read-state calendar selection")
				}
			}
			ids, scanned, selectionBytes := []string{}, 0, 0
			collect := func(uri string, publishedAt time.Time) error {
				scanned++
				if cutoff.IsZero() || publishedAt.Before(cutoff) {
					ids = append(ids, uri)
					selectionBytes += len(uri) + 4
				}
				if len(ids) > 100000 || scanned > 250000 || selectionBytes > 8*1024*1024 {
					return httpx.Errorf(http.StatusRequestEntityTooLarge, "Select a smaller read scope")
				}
				return nil
			}
			if unread {
				for _, article := range private {
					if err := collect(article.item.EntryID, time.Time{}); err != nil {
						return err
					}
				}
				err = forEachBulkURI(ctx, tx, auth.DID, requested, now, func(uri string) error {
					return collect(uri, time.Time{})
				})
			} else if err = includePrivateUnread(private, collect); err != nil {
				return err
			} else if body.Before == nil {
				err = forEachUnreadURI(ctx, tx, auth.DID, requested, func(uri string) error {
					return collect(uri, time.Time{})
				})
			} else {
				err = forEachUnread(ctx, tx, auth.DID, requested, collect)
			}
			if err != nil {
				return err
			}
			if unread && body.Preview != nil {
				wanted := make(map[string]bool, len(*body.Preview))
				for _, uri := range *body.Preview {
					wanted[uri] = true
				}
				preview := []string{}
				for _, uri := range ids {
					if wanted[uri] {
						preview = append(preview, uri)
						delete(wanted, uri)
					}
				}
				result.PreviewSubjectURIs = &preview
			}
			result.Selection, result.SubjectURIs, result.Calendar = readstate.SelectionExact, &ids, calendar
			return nil
		}
		boundaries, err := prepareBoundaries(ctx, tx, auth.DID, requested, now)
		if err != nil {
			return err
		}
		if !unread && body.Preview != nil && len(boundaries) > 1000 {
			return httpx.Errorf(http.StatusRequestEntityTooLarge, "Select a smaller read scope")
		}
		result.Selection, result.Boundaries = readstate.SelectionBoundaries, &boundaries
		if body.Preview != nil {
			preview, err := previewBoundaries(ctx, tx, boundaries, *body.Preview)
			if err != nil {
				return err
			}
			result.PreviewSubjectURIs = &preview
		}
		return nil
	})
	if err != nil {
		return err
	}
	status, err := pdsStatus(ctx, s.db.Reader(), auth.DID)
	if err != nil {
		return err
	}
	if status.LegacyRevision != result.LegacyRevision || !sameOptionalString(status.ManifestCID, result.ManifestCID) {
		return httpx.Errorf(http.StatusConflict, "Read state changed during selection; refresh and retry")
	}
	return pdsJSON(w, result)
}

func sameOptionalString(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func previewBoundaries(ctx context.Context, db rowsQueryer, boundaries []readstate.Boundary, subjectURIs []string) ([]string, error) {
	// A synthetic read distinguishes covered subjects from unmatched subjects,
	// which resolve to unread by default even when no boundary applies.
	operations := make([]readstate.Operation, len(boundaries))
	for index, boundary := range boundaries {
		operations[index] = readstate.NewBoundaryOperation("preview-"+strconv.Itoa(index), int64(index+1), readstate.StateRead,
			boundary.CreatedAt, []readstate.Boundary{boundary})
	}
	projection, err := readstate.NewProjection(operations, int64(len(operations)), readstate.ProjectionSource{})
	if err != nil {
		return nil, err
	}
	values, err := json.Marshal(subjectURIs)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `SELECT uri,author_did,publication_site,created_at FROM content_items
		WHERE uri IN (SELECT value FROM json_each(?)) ORDER BY uri COLLATE BINARY`, string(values))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []string{}
	for rows.Next() {
		var subject readstate.Subject
		var at string
		if err := rows.Scan(&subject.URI, &subject.AuthorDID, &subject.PublicationSite, &at); err != nil {
			return nil, err
		}
		subject.CreatedAt, err = readstate.ParseDate(at)
		if err != nil {
			return nil, err
		}
		if projection.Resolve(subject).IsRead {
			result = append(result, subject.URI)
		}
	}
	return result, rows.Err()
}
