package personalspace

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/repo"
)

type doerFunc func(*http.Request) (*http.Response, error)

func (f doerFunc) Do(req *http.Request) (*http.Response, error) { return f(req) }
func response(status int, body any) *http.Response {
	data, _ := json.Marshal(body)
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(data)))}
}
func token(viewer, space, key string, expires int64) string {
	header, _ := json.Marshal(map[string]string{"typ": "atproto-space-credential+jwt", "alg": "ES256K", "kid": "#atproto"})
	payload, _ := json.Marshal(map[string]any{"iss": viewer, "sub": space, "iat": time.Now().Unix(), "exp": expires, "jti": "test-id", "cnf": map[string]string{"kid": key}})
	return base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(payload) + ".test-signature"
}
func setup(t *testing.T, after doerFunc) *Reader {
	t.Helper()
	calls := 0
	r, err := newReader(context.Background(), "did:plc:viewer", "viewer-delegation", "https://pds.example", doerFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if calls > 1 {
			return after(req)
		}
		if req.URL.Path != "/xrpc/com.atproto.space.authorizeSpaceSync" || req.Method != "POST" {
			t.Fatalf("unexpected credential request %s", req.URL.Path)
		}
		if req.Header.Get("Authorization") != "" {
			t.Fatal("delegation exchange must not forward OAuth tokens")
		}
		var body map[string]string
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["delegationToken"] != "viewer-delegation" {
			t.Fatal("missing delegation")
		}
		if !strings.HasPrefix(body["credentialKey"], "did:key:z") {
			t.Fatal("invalid credential key")
		}
		return response(200, map[string]string{"credential": token("did:plc:viewer", body["space"], body["credentialKey"], time.Now().Unix()+600)}), nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func TestCredentialHTTPMessageSignature(t *testing.T) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	headers, err := credentialHeaders("credential-token", "did:plc:viewer", key)
	if err != nil {
		t.Fatal(err)
	}
	if headers.Get("Authorization") != "Atproto-Space-Credential credential-token" || headers.Get("Atproto-Space-Audience") != "did:plc:viewer" || headers.Get("Signature-Input") != "sig="+signatureParams {
		t.Fatal("incompatible credential headers")
	}
	encoded := strings.TrimSuffix(strings.TrimPrefix(headers.Get("Signature"), "sig=:"), ":")
	signature, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(signature) != 64 {
		t.Fatal("bad compact signature")
	}
	base := `"authorization": Atproto-Space-Credential credential-token` + "\n" + `"atproto-space-audience": did:plc:viewer` + "\n" + `"@signature-params": ` + signatureParams
	digest := sha256.Sum256([]byte(base))
	if !ecdsa.Verify(&key.PublicKey, digest[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
		t.Fatal("signature verification failed")
	}
	parsed, err := repo.ParseSigningKey(strings.TrimPrefix(didKey(&key.PublicKey), "did:key:"))
	if err != nil {
		t.Fatal(err)
	}
	if err = parsed.Verify(signature, []byte(base)); err != nil {
		t.Fatal(err)
	}
}
func TestReaderListsPrivateScopeAndCachesGet(t *testing.T) {
	calls := 0
	r := setup(t, func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.Path != "/xrpc/com.atproto.space.listRecords" {
			t.Fatal("Get must use list, not unverified direct get")
		}
		q := req.URL.Query()
		if q.Get("limit") != "25" {
			t.Fatal("private record page can exceed response budget")
		}
		if q.Get("space") != "at:space/did:plc:viewer/"+SpaceType+"/self" || q.Get("repo") != "did:plc:viewer" || q.Get("collection") != "app.thesocialwire.readStateJournalShard" {
			t.Fatal("wrong scope")
		}
		if req.Header.Get("Signature") == "" || req.Header.Get("Authorization") == "" {
			t.Fatal("missing credential signature")
		}
		return response(200, map[string]any{"records": []any{map[string]any{"collection": q.Get("collection"), "rkey": "one", "cid": "bafy-test", "value": map[string]any{"$type": q.Get("collection"), "version": 1}}}}), nil
	})
	page, err := r.ListRecords(context.Background(), "app.thesocialwire.readStateJournalShard", "")
	if err != nil || len(page.Records) != 1 {
		t.Fatalf("list %v %v", page, err)
	}
	record, err := r.GetRecord(context.Background(), "app.thesocialwire.readStateJournalShard", "one")
	if err != nil || record == nil {
		t.Fatal(err)
	}
	if calls != 1 || record.URI != r.SpaceURI()+"/did:plc:viewer/app.thesocialwire.readStateJournalShard/one" {
		t.Fatal("scope/cache mismatch")
	}
}
func TestCredentialBindingRejectsWrongScopeKeyAndExpiry(t *testing.T) {
	now := time.Now()
	valid := token("did:plc:viewer", "space", "did:key:expected", now.Unix()+600)
	if _, err := validateCredential(valid, "space", "did:plc:viewer", "did:key:expected", now); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ space, viewer, key, token string }{
		{"wrong", "did:plc:viewer", "did:key:expected", valid}, {"space", "did:plc:other", "did:key:expected", valid}, {"space", "did:plc:viewer", "did:key:wrong", valid}, {"space", "did:plc:viewer", "did:key:expected", token("did:plc:viewer", "space", "did:key:expected", now.Unix()-1)},
	} {
		if _, err := validateCredential(test.token, test.space, test.viewer, test.key, now); err == nil {
			t.Fatal("accepted misbound credential")
		}
	}
}
func TestReaderRejectsForeignRecordsAndRedirects(t *testing.T) {
	for _, status := range []int{200, 302} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			r := setup(t, func(req *http.Request) (*http.Response, error) {
				return response(status, map[string]any{"records": []any{map[string]any{"collection": "other.collection.record", "rkey": "one", "cid": "x", "value": map[string]any{"$type": "other.collection.record"}}}}), nil
			})
			if _, err := r.ListRecords(context.Background(), "app.thesocialwire.readStateJournal", ""); err == nil {
				t.Fatal("accepted unsafe response")
			}
		})
	}
}
func TestReaderRejectsOversizedAndMissingPages(t *testing.T) {
	for _, body := range []string{`{}`, strings.Repeat("x", maximumPageBytes+1)} {
		r := setup(t, func(req *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
		})
		if _, err := r.ListRecords(context.Background(), "app.thesocialwire.readStateJournal", ""); err == nil {
			t.Fatal("accepted malformed/oversized page")
		}
	}
}
func TestReaderDoesNotExposeUpstreamSecrets(t *testing.T) {
	r := setup(t, func(req *http.Request) (*http.Response, error) {
		return response(403, map[string]string{"error": "Forbidden", "message": "private-secret viewer-delegation"}), nil
	})
	_, err := r.ListRecords(context.Background(), "app.thesocialwire.readStateJournal", "")
	if err == nil || strings.Contains(err.Error(), "private-secret") || strings.Contains(err.Error(), "viewer-delegation") {
		t.Fatal("unsafe diagnostics")
	}
}

func TestEmptySkyreaderRepositoryIsDistinctFromMissing(t *testing.T) {
	for _, exists := range []bool{true, false} {
		reader := setup(t, func(*http.Request) (*http.Response, error) {
			if exists {
				return response(200, map[string]any{"records": []any{}}), nil
			}
			return response(400, map[string]string{"error": "RepoNotFound"}), nil
		})
		page, err := reader.ListRecords(t.Context(), "app.skyreader.feed.subscription", "")
		if err != nil || len(page.Records) != 0 || reader.ListedRepository() != exists {
			t.Fatalf("exists=%v page=%v err=%v", exists, page, err)
		}
	}
}

func TestSkyreaderDelegationIsBoundToExternalSpaceAndOwner(t *testing.T) {
	const viewer = "did:plc:viewer"
	const base = "https://pds.example"
	scope := "at:space/" + viewer + "/" + SkyreaderSubscriptions + "/self"
	for _, wrong := range []bool{false, true} {
		calls := 0
		reader, err := newTypedReader(t.Context(), viewer, "skyreader-only", base, SkyreaderSubscriptions, doerFunc(func(req *http.Request) (*http.Response, error) {
			calls++
			if calls == 1 {
				var body map[string]string
				if err := json.NewDecoder(req.Body).Decode(&body); err != nil || body["space"] != scope || body["delegationToken"] != "skyreader-only" || req.Header.Get("Authorization") != "" {
					t.Fatal("incorrect credential exchange", body, err)
				}
				bound := scope
				if wrong {
					bound = "at:space/" + viewer + "/" + SpaceType + "/self"
				}
				return response(200, map[string]string{"credential": token(viewer, bound, body["credentialKey"], time.Now().Unix()+600)}), nil
			}
			q := req.URL.Query()
			if q.Get("space") != scope || q.Get("repo") != viewer || q.Get("collection") != "app.skyreader.feed.subscription" || req.Header.Get("Signature") == "" {
				t.Fatal("incorrect authorized listing", q)
			}
			return response(200, map[string]any{"records": []any{}}), nil
		}))
		if wrong {
			if err == nil || calls != 1 {
				t.Fatal("credential for unrelated space accepted")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		ctx := WithSkyreaderReader(t.Context(), viewer, reader)
		if FromContext(ctx, viewer) != nil {
			t.Fatal("external grant authorized Social Wire")
		}
		if rows, err := PrivateSubscriptionRecords(ctx, "did:plc:other"); err != nil || len(rows) != 0 || calls != 1 {
			t.Fatal("foreign viewer used delegation")
		}
		if rows, err := PrivateSubscriptionRecords(ctx, viewer); err != nil || len(rows) != 0 || calls != 2 || !SkyreaderExists(ctx, viewer) {
			t.Fatal("owner listing failed", err)
		}
	}
}

func TestLargeHistoricalCollectionUsesCompactPages(t *testing.T) {
	for _, collection := range []string{"app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState"} {
		t.Run(collection, func(t *testing.T) {
			const total = 3201
			calls := 0
			r := setup(t, func(req *http.Request) (*http.Response, error) {
				q := req.URL.Query()
				if q.Get("limit") != "100" || q.Get("collection") != collection {
					t.Fatalf("unexpected listing %v", q)
				}
				start := calls * 100
				if start != 0 && q.Get("cursor") != strconv.Itoa(start) {
					t.Fatalf("unexpected cursor %q", q.Get("cursor"))
				}
				end := min(start+100, total)
				rows := make([]any, 0, end-start)
				for i := start; i < end; i++ {
					rows = append(rows, map[string]any{"collection": collection, "rkey": strconv.Itoa(i), "cid": "test", "value": map[string]string{"$type": collection}})
				}
				cursor := ""
				if end < total {
					cursor = strconv.Itoa(end)
				}
				calls++
				return response(200, map[string]any{"records": rows, "cursor": cursor}), nil
			})
			var cursor string
			count := 0
			for {
				page, err := r.ListRecords(t.Context(), collection, cursor)
				if err != nil {
					t.Fatal(err)
				}
				count += len(page.Records)
				cursor = page.Cursor
				if cursor == "" {
					break
				}
			}
			if calls != 33 || count != total {
				t.Fatalf("received %d rows in %d pages", count, calls)
			}
		})
	}
}

func TestOversizedHistoricalPageRetriesItsCursorWithSmallPages(t *testing.T) {
	var requests []string
	r := setup(t, func(req *http.Request) (*http.Response, error) {
		q := req.URL.Query()
		requests = append(requests, q.Get("cursor")+"/"+q.Get("limit"))
		if q.Get("limit") == "100" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(strings.Repeat("x", maximumPageBytes+1)))}, nil
		}
		return response(200, map[string]any{"records": []any{}, "cursor": "following"}), nil
	})
	page, err := r.ListRecords(t.Context(), "app.thesocialwire.entryReadState", "middle")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = r.ListRecords(t.Context(), "app.thesocialwire.entryReadState", page.Cursor); err != nil {
		t.Fatal(err)
	}
	want := []string{"middle/100", "middle/25", "following/25"}
	if !slices.Equal(requests, want) || r.bytes <= maximumPageBytes {
		t.Fatalf("attempts %v, bytes %d", requests, r.bytes)
	}
}

func TestPersonalSpaceTransportTimeoutIsRetryable(t *testing.T) {
	r := setup(t, func(req *http.Request) (*http.Response, error) {
		return nil, &url.Error{Op: "Get", URL: req.URL.String(), Err: os.ErrDeadlineExceeded}
	})
	_, err := r.ListRecords(t.Context(), "app.thesocialwire.entryReadState", "")
	if !errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "pds.example") {
		t.Fatalf("unexpected timeout: %v", err)
	}
}
