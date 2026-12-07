package oauthclient

import (
	"net/http"
	"strings"
	"testing"
)

func TestSchedulingScopeBoundToConnectedActorAndPrivateCollections(t *testing.T) {
	original := strings.Fields(Scope)[1]
	expanded := "space?spaceType=app.thesocialwire.personal&collection=app.thesocialwire.scheduleRevision&authority=" + actor +
		"&manage=create&collection=community.lexicon.calendar.event&action=read&action=delete&action=update&action=create&collection=at.skej.schedule&skey=self"
	for _, test := range []struct {
		name, space string
		ok          bool
	}{
		{"advertised", original, true}, {"normalized", expanded, true},
		{"other delegate", strings.Replace(expanded, actor, "did:web:other.test", 1), false},
		{"missing revision collection", strings.Replace(expanded, "&collection=app.thesocialwire.scheduleRevision", "", 1), false},
		{"read only", original + "&action=read", false}, {"no private grant", "", false},
		{"wrong key", original + "&skey=other", false},
	} {
		t.Run(test.name, func(t *testing.T) {
			grant := strings.Replace(Scope, original, test.space, 1)
			if hasScopes(grant, actor) != test.ok {
				t.Fatal("unexpected scheduling consent result")
			}
		})
	}
	if hasScopes(strings.Replace(Scope, "repo:at.skej.schedule?action=delete", "", 1), actor) {
		t.Fatal("accepted a grant missing public cleanup")
	}
}

func TestRestoringAndRefreshingSchedulingSessionChecksStoredScope(t *testing.T) {
	session := Session{DID: actor, DPoPKeyJSON: legacyKey}
	token := tokenReply{AccessToken: "old", RefreshToken: "old-refresh", Type: "DPoP", Subject: actor, Scope: Scope}
	full, err := encodeSession(session, token, pdsOrigin, serverOrigin+"/token")
	if err != nil {
		t.Fatal(err)
	}
	store := &testStore{session: full}
	original, err := load(t.Context(), actor, store)
	if err != nil {
		t.Fatal(err)
	}
	client := New(clientOrigin, &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		return responseWith(200, `{"access_token":"new","refresh_token":"rotated","token_type":"DPoP","scope":"atproto","sub":"`+actor+`"}`, ""), nil
	})})
	if _, err := client.refreshSession(t.Context(), original, store); !IsAuthFailure(err) {
		t.Fatalf("reduced scope should require reconnection: %v", err)
	}
	if store.replacements != 1 {
		t.Fatal("rotated refresh token not persisted")
	}
	if _, err := load(t.Context(), actor, store); !IsAuthFailure(err) {
		t.Fatal("previously stored narrow grant appeared ready")
	}
}

func TestPreviouslyAuthorizedSchedulerCanPublishExistingPrivateSchedules(t *testing.T) {
	old := strings.Replace(Scope, "repo:community.lexicon.calendar.event?action=create&action=update", "repo:community.lexicon.calendar.event?action=delete", 1)
	if !hasStoredScopes(old, actor) || hasScopes(old, actor) {
		t.Fatal("old consent must remain usable for queued work, and new connections must grant public calendar edits")
	}
}
