package reader

// Drive each lookup from the viewer's journal. An exact-only journal needs just
// a primary-key probe per read entry, even when the global feed has millions.
func projectionMarkInsert(hasBoundaries bool) string {
	const exact = `SELECT e.subject_uri AS uri,COALESCE(c.created_at,e.acted_at) AS created_at,e.sequence,e.is_read
 FROM appview_pds_read_state_exact e LEFT JOIN content_items c ON c.uri=e.subject_uri WHERE e.viewer_did=?1`
	if !hasBoundaries {
		return "INSERT INTO read_marks SELECT ?1,uri,created_at FROM (" + exact + " AND e.is_read=1)"
	}
	// Enumerate an author's scoped sites separately so SQLite can seek by
	// (author, publication_site), including on the shared RSS author.
	const covered = ` AND c.created_at_us<=b.boundary_at_us
 AND (c.created_at_us<b.boundary_at_us OR b.boundary_uri IS NULL OR c.uri<=b.boundary_uri)`
	return `INSERT INTO read_marks SELECT ?1,uri,created_at FROM (` + exact + `
 UNION ALL
 SELECT c.uri,c.created_at,b.sequence,b.is_read FROM appview_pds_read_state_boundaries b
 CROSS JOIN content_items c INDEXED BY idx_content_items_author_created_uri
 WHERE b.viewer_did=?1 AND json_array_length(b.scope_keys)=0 AND c.author_did=b.author_did` + covered + `
 UNION ALL
 SELECT c.uri,c.created_at,b.sequence,b.is_read FROM appview_pds_read_state_boundaries b
 CROSS JOIN json_each(b.scope_keys) site
 CROSS JOIN content_items c INDEXED BY idx_content_items_author_site_created_uri
 WHERE b.viewer_did=?1 AND c.author_did=b.author_did AND c.publication_site=site.value` + covered + `
 ) GROUP BY uri,created_at
 HAVING MAX(CASE WHEN is_read THEN sequence ELSE -1 END)>MAX(CASE WHEN NOT is_read THEN sequence ELSE -1 END)`
}
