package execution_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// itemsConnector is a minimal connector over GET /items. Extra YAML is
// spliced into the connection and the capability policy.
func itemsConnector(t *testing.T, connection, policy string) *spec.Connector {
	t.Helper()
	doc := `
apiVersion: studio.grafana.io/v1alpha1
kind: Connector
metadata: {id: items, name: Items}
connection:
` + connection + `
capabilities:
  - id: listItems
    name: List items
    type: query
    execution: {method: GET, path: /items}
    output:
      format: table
      extraction: {expression: "$.items[*]"}
      fields:
        - {name: id, source: id, type: string}
    policy:
      readOnly: true
` + policy
	c, diags, err := spec.Prepare([]byte(doc))
	if err != nil || diags.HasErrors() {
		t.Fatalf("%v %v", err, diags.Err())
	}
	return c
}

func writeItems(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"items":[{"id":"a"},{"id":"b"}]}`))
}

func newExecutor() *execution.Executor {
	return execution.New(execution.Options{Network: localPolicy, RetryBaseDelay: time.Millisecond})
}

func run(t *testing.T, e *execution.Executor, c *spec.Connector, conn execution.Connection) (*execution.Result, error) {
	t.Helper()
	return e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listItems"})
}

func TestRetriesTransientFailures(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		switch calls.Add(1) {
		case 1:
			w.WriteHeader(http.StatusServiceUnavailable)
		case 2:
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(http.StatusTooManyRequests)
		default:
			writeItems(w)
		}
	}))
	defer srv.Close()
	res, err := run(t, newExecutor(), itemsConnector(t, "  authentication: {type: none}", ""),
		execution.Connection{Config: map[string]any{"baseURL": srv.URL}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows() != 2 || res.Stats.Retries != 2 || res.Stats.Requests != 3 {
		t.Fatalf("rows=%d retries=%d requests=%d", res.Rows(), res.Stats.Retries, res.Stats.Requests)
	}
}

func TestRetryLimits(t *testing.T) {
	cases := []struct {
		name     string
		status   int
		header   string
		policy   string
		wantCat  execution.Category
		wantHits int32
	}{
		{"client errors are final", http.StatusBadRequest, "", "", execution.CategoryUpstream, 1},
		{"server errors other than 502-504 are final", http.StatusInternalServerError, "", "", execution.CategoryUpstream, 1},
		{"default is two retries", http.StatusBadGateway, "", "", execution.CategoryUpstream, 3},
		{"retries can be disabled", http.StatusBadGateway, "", "      retry: {maxRetries: 0}\n", execution.CategoryUpstream, 1},
		{"long Retry-After is not awaited", http.StatusTooManyRequests, "120", "", execution.CategoryRateLimit, 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				calls.Add(1)
				if tc.header != "" {
					w.Header().Set("Retry-After", tc.header)
				}
				w.WriteHeader(tc.status)
			}))
			defer srv.Close()
			_, err := run(t, newExecutor(), itemsConnector(t, "  authentication: {type: none}", tc.policy),
				execution.Connection{Config: map[string]any{"baseURL": srv.URL}})
			_ = expectCategory(t, err, tc.wantCat)
			if calls.Load() != tc.wantHits {
				t.Fatalf("calls = %d, want %d", calls.Load(), tc.wantHits)
			}
		})
	}
}

func TestRetriesStopAtDeadline(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "2")
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}", "      timeout: 1s\n")
	start := time.Now()
	_, err := run(t, newExecutor(), c, execution.Connection{Config: map[string]any{"baseURL": srv.URL}})
	_ = expectCategory(t, err, execution.CategoryUpstream)
	if time.Since(start) > 500*time.Millisecond {
		t.Fatalf("waited %s for a retry that could not fit the deadline", time.Since(start))
	}
}

func TestRateLimit(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		writeItems(w)
	}))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}\n  rateLimit: {requestsPerSecond: 20, burst: 2}", "")
	conn := execution.Connection{ID: "ds-1", Config: map[string]any{"baseURL": srv.URL}}
	e := newExecutor()
	start := time.Now()
	for range 4 {
		if _, err := run(t, e, c, conn); err != nil {
			t.Fatal(err)
		}
	}
	// Two requests use the burst; the next two wait 50 ms each.
	if d := time.Since(start); d < 80*time.Millisecond {
		t.Fatalf("4 requests at 20/s with burst 2 took only %s", d)
	}

	// A connection that cannot wait within its deadline fails fast.
	slow := itemsConnector(t, "  authentication: {type: none}\n  rateLimit: {requestsPerSecond: 0.1}", "      timeout: 1s\n")
	if _, err := run(t, e, slow, conn); err != nil {
		t.Fatal(err)
	}
	_, err := run(t, e, slow, conn)
	_ = expectCategory(t, err, execution.CategoryRateLimit)

	// Limits are per connection.
	if _, err := run(t, e, slow, execution.Connection{ID: "ds-2", Config: conn.Config}); err != nil {
		t.Fatal(err)
	}
}

func TestConnectionTightensRateLimit(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { writeItems(w) }))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}", "      timeout: 1s\n")
	conn := execution.Connection{ID: "ds", Config: map[string]any{"baseURL": srv.URL}, Limits: execution.Limits{RequestsPerSecond: 0.1}}
	e := newExecutor()
	if _, err := run(t, e, c, conn); err != nil {
		t.Fatal(err)
	}
	_, err := run(t, e, c, conn)
	_ = expectCategory(t, err, execution.CategoryRateLimit)
}

// oauthServer is an API protected by tokens from its own token endpoint.
type oauthServer struct {
	*httptest.Server
	tokenCalls atomic.Int32
	mu         sync.Mutex
	valid      map[string]bool
	lastForm   map[string]string
	basicUser  string
	expiresIn  any
}

func newOAuthServer(t *testing.T) *oauthServer {
	o := &oauthServer{valid: map[string]bool{}, expiresIn: 3600}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /oauth/token", func(w http.ResponseWriter, r *http.Request) {
		n := o.tokenCalls.Add(1)
		_ = r.ParseForm()
		user, pass, hasBasic := r.BasicAuth()
		id, secret := r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
		if hasBasic {
			// RFC 6749 §2.3.1: Basic credentials are form-encoded.
			id, _ = url.QueryUnescape(user)
			secret, _ = url.QueryUnescape(pass)
		}
		o.mu.Lock()
		o.basicUser = user
		o.lastForm = map[string]string{}
		for k := range r.PostForm {
			o.lastForm[k] = r.PostForm.Get(k)
		}
		o.mu.Unlock()
		if r.PostForm.Get("grant_type") != "client_credentials" || id != "client a&b" || secret != "s3cret" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"invalid_client","error_description":"bad secret s3cret"}`))
			return
		}
		tok := fmt.Sprintf("token-%d", n)
		o.mu.Lock()
		o.valid[tok] = true
		o.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": tok, "token_type": "Bearer", "expires_in": o.expiresIn})
	})
	mux.HandleFunc("GET /items", func(w http.ResponseWriter, r *http.Request) {
		o.mu.Lock()
		ok := o.valid[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
		o.mu.Unlock()
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		writeItems(w)
	})
	o.Server = httptest.NewServer(mux)
	t.Cleanup(o.Close)
	return o
}

const oauthConnection = `  authentication:
    type: oauth2ClientCredentials
    tokenURL: /oauth/token
    clientIdRef: clientId
    clientSecretRef: clientSecret
    scopes: [items.read, audit.read]
    audience: https://items.example
  secrets:
    - {name: clientId, required: true}
    - {name: clientSecret, required: true}`

func oauthConn(o *oauthServer, secret string) execution.Connection {
	return execution.Connection{Config: map[string]any{"baseURL": o.URL},
		Secrets: map[string]string{"clientId": "client a&b", "clientSecret": secret}}
}

func TestOAuth2ClientCredentials(t *testing.T) {
	o := newOAuthServer(t)
	c := itemsConnector(t, oauthConnection, "")
	e := newExecutor()
	for range 3 {
		res, err := run(t, e, c, oauthConn(o, "s3cret"))
		if err != nil {
			t.Fatal(err)
		}
		if res.Rows() != 2 {
			t.Fatalf("rows = %d", res.Rows())
		}
	}
	if n := o.tokenCalls.Load(); n != 1 {
		t.Fatalf("token requests = %d, want 1 (cached)", n)
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	// Basic client authentication form-encodes the client ID (RFC 6749 §2.3.1).
	if o.basicUser != "client+a%26b" {
		t.Fatalf("basic user = %q", o.basicUser)
	}
	if o.lastForm["scope"] != "items.read audit.read" || o.lastForm["audience"] != "https://items.example" || o.lastForm["client_secret"] != "" {
		t.Fatalf("form = %v", o.lastForm)
	}
}

func TestOAuth2RefreshesRevokedToken(t *testing.T) {
	o := newOAuthServer(t)
	c := itemsConnector(t, oauthConnection, "")
	e := newExecutor()
	if _, err := run(t, e, c, oauthConn(o, "s3cret")); err != nil {
		t.Fatal(err)
	}
	o.mu.Lock()
	clear(o.valid) // the API revokes the token
	o.mu.Unlock()
	if _, err := run(t, e, c, oauthConn(o, "s3cret")); err != nil {
		t.Fatal(err)
	}
	if n := o.tokenCalls.Load(); n != 2 {
		t.Fatalf("token requests = %d, want 2", n)
	}
}

func TestOAuth2ExpiredTokenIsRefreshed(t *testing.T) {
	o := newOAuthServer(t)
	o.expiresIn = "1" // string values are accepted; 1 s minus the margin
	c := itemsConnector(t, oauthConnection, "")
	e := newExecutor()
	for range 2 {
		if _, err := run(t, e, c, oauthConn(o, "s3cret")); err != nil {
			t.Fatal(err)
		}
		time.Sleep(950 * time.Millisecond)
	}
	if n := o.tokenCalls.Load(); n != 2 {
		t.Fatalf("token requests = %d, want 2", n)
	}
}

func TestOAuth2Failures(t *testing.T) {
	o := newOAuthServer(t)
	e := newExecutor()

	_, err := run(t, e, itemsConnector(t, oauthConnection, ""), oauthConn(o, "wrong"))
	xe := expectCategory(t, err, execution.CategoryAuthentication)
	if !strings.Contains(xe.Message, "invalid_client") || strings.Contains(xe.Message, "s3cret") {
		t.Fatalf("message = %q", xe.Message)
	}

	body := strings.Replace(oauthConnection, "clientSecretRef: clientSecret", "clientSecretRef: clientSecret\n    clientAuthentication: body", 1)
	if _, err := run(t, e, itemsConnector(t, body, ""), oauthConn(o, "s3cret")); err != nil {
		t.Fatalf("body client authentication: %v", err)
	}

	// The token endpoint is subject to the network policy.
	remote := strings.Replace(oauthConnection, "tokenURL: /oauth/token", "tokenURL: https://10.0.0.1/token", 1)
	_, err = run(t, e, itemsConnector(t, remote, ""), oauthConn(o, "s3cret"))
	_ = expectCategory(t, err, execution.CategoryNetworkPolicy)
}

func TestOAuth2TokenEndpointRedirectsAreRefused(t *testing.T) {
	o := newOAuthServer(t)
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, o.URL+"/oauth/token", http.StatusTemporaryRedirect)
	}))
	defer redirect.Close()
	conn := strings.Replace(oauthConnection, "tokenURL: /oauth/token", "tokenURL: "+redirect.URL+"/token", 1)
	_, err := run(t, newExecutor(), itemsConnector(t, conn, ""), oauthConn(o, "s3cret"))
	_ = expectCategory(t, err, execution.CategoryNetworkPolicy)
	if o.tokenCalls.Load() != 0 {
		t.Fatal("credentials were sent to the redirect target")
	}
}

func TestMockOrdersOAuth(t *testing.T) {
	srv := ordersServer(t)
	c := connector(t, "order-management/connector.yaml")
	c.Connection.Secrets = []spec.Secret{{Name: "clientId", Required: true}, {Name: "clientSecret", Required: true}}
	c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, TokenURL: "/oauth/token",
		ClientIDRef: "clientId", ClientSecretRef: "clientSecret", ClientAuthentication: spec.ClientAuthBasic}
	if err := spec.Validate(c).Err(); err != nil {
		t.Fatal(err)
	}
	conn := execution.Connection{Config: map[string]any{"baseURL": srv.URL},
		Secrets: map[string]string{"clientId": mockapi.OrdersClientID, "clientSecret": mockapi.OrdersClientSecret}}
	res, err := newExecutor().Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders", Parameters: map[string]any{"limit": 5}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows() != 5 {
		t.Fatalf("rows = %d", res.Rows())
	}
}
