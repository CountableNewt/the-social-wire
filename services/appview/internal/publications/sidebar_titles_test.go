package publications

import "testing"

func TestRestorePublicationTitles(t *testing.T) {
	const did = "did:plc:l4edfel22exejp7mewt6f3ky"
	const id = "at://" + did + "/site.standard.publication/3mpyvy4bjmxot"
	cached := &Sidebar{AllRows: []Row{
		{PublicationID: id, AuthorDID: did, Title: "Techdirt"},
		{PublicationID: id + "2", AuthorDID: did, Title: "Removed"},
	}}
	rows := map[string]Row{id: {PublicationID: id, AuthorDID: did, Title: did}, did: {PublicationID: did, AuthorDID: did, Title: did}}
	restorePublicationTitles(rows, cached)
	if rows[id].Title != "Techdirt" || len(rows) != 2 || rows[did].Title != did {
		t.Fatalf("unexpected rows: %+v", rows)
	}
	rows[id] = Row{PublicationID: id, AuthorDID: did, Title: "Renamed"}
	restorePublicationTitles(rows, cached)
	if rows[id].Title != "Renamed" {
		t.Fatal("lost fresh title")
	}
}
