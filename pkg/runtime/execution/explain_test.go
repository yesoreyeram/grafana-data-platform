package execution_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
)

func TestExplainDoesNotSendRequestsOrSecrets(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { calls.Add(1) }))
	defer srv.Close()
	c := connector(t, "order-management/connector.yaml")
	conn := ordersConn(srv)
	plan, err := newExecutor().Explain(c, conn, execution.Invocation{CapabilityID: "listOrders", Parameters: map[string]any{"status": "failed"}})
	if err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 0 {
		t.Fatal("explain sent a request")
	}
	if plan.Method != "GET" || !strings.Contains(plan.URL, "status=failed") || plan.NetworkPolicy != "allowed" {
		t.Fatalf("plan = %+v", plan)
	}
	for _, h := range plan.Headers {
		if strings.Contains(h.Value, conn.Secrets["apiToken"]) {
			t.Fatalf("plan exposes a secret in %s", h.Name)
		}
	}
	if plan.Authentication.Type != "bearer" || plan.Authentication.Secrets[0] != "apiToken" {
		t.Fatalf("auth = %+v", plan.Authentication)
	}

	// Secrets are not needed, and the network policy is reported, not enforced.
	conn.Secrets = nil
	strict := execution.New(execution.Options{Network: policy.Network{}})
	plan, err = strict.Explain(c, conn, execution.Invocation{CapabilityID: "listOrders"})
	if err != nil {
		t.Fatal(err)
	}
	if plan.NetworkPolicy == "allowed" {
		t.Fatal("expected the strict policy to refuse a plain-HTTP loopback URL")
	}

	// Invalid parameters fail as they would when executing.
	_, err = newExecutor().Explain(c, conn, execution.Invocation{CapabilityID: "listOrders", Parameters: map[string]any{"limit": "x"}})
	_ = expectCategory(t, err, execution.CategoryValidation)
}

func TestExplainIsDeterministic(t *testing.T) {
	c := connector(t, "order-management/connector.yaml")
	conn := execution.Connection{Config: map[string]any{"baseURL": "https://orders.example.com"}}
	inv := execution.Invocation{CapabilityID: "orderTimeseries",
		TimeRange: execution.TimeRange{From: anchor.Add(-time.Hour), To: anchor}}
	a, err := newExecutor().Explain(c, conn, inv)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := newExecutor().Explain(c, conn, inv)
	if a.URL != b.URL || len(a.Headers) != len(b.Headers) {
		t.Fatalf("plans differ: %s vs %s", a.URL, b.URL)
	}
}

func TestResultCache(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		writeItems(w)
	}))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}", "      cacheTTL: 1m\n")
	e := newExecutor()
	conn := execution.Connection{ID: "ds-1", Config: map[string]any{"baseURL": srv.URL}}

	first, err := run(t, e, c, conn)
	if err != nil {
		t.Fatal(err)
	}
	second, err := run(t, e, c, conn)
	if err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 || !second.Stats.Cached || first.Stats.Cached || second.Rows() != 2 {
		t.Fatalf("calls=%d cached=%v rows=%d", calls.Load(), second.Stats.Cached, second.Rows())
	}
	// Mutating a returned result does not change the cached copy.
	second.Columns[0].Values[0] = "mutated"
	third, _ := run(t, e, c, conn)
	if third.Columns[0].Values[0] != "a" {
		t.Fatal("the cache returned a shared result")
	}

	// Other connections, other credentials and previews do not share entries.
	_, _ = run(t, e, c, execution.Connection{ID: "ds-2", Config: conn.Config})
	_, _ = run(t, e, c, execution.Connection{ID: "ds-1", Config: conn.Config, Secrets: map[string]string{"x": "y"}})
	_, _ = run(t, e, c, execution.Connection{Config: conn.Config})
	_, _ = run(t, e, c, execution.Connection{Config: conn.Config})
	if calls.Load() != 5 {
		t.Fatalf("calls = %d, want 5", calls.Load())
	}

	// Without cacheTTL nothing is cached.
	plain := itemsConnector(t, "  authentication: {type: none}", "")
	before := calls.Load()
	_, _ = run(t, e, plain, conn)
	_, _ = run(t, e, plain, conn)
	if calls.Load()-before != 2 {
		t.Fatal("results were cached without cacheTTL")
	}
}

func TestFailuresAreNotCached(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		writeItems(w)
	}))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}", "      cacheTTL: 1m\n")
	conn := execution.Connection{ID: "ds", Config: map[string]any{"baseURL": srv.URL}}
	e := newExecutor()
	if _, err := run(t, e, c, conn); err == nil {
		t.Fatal("expected the first call to fail")
	}
	if res, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listItems"}); err != nil || res.Stats.Cached {
		t.Fatalf("err=%v cached=%v", err, res.Stats.Cached)
	}
}

func TestTimeRangeOnlyInCacheKeyWhenBound(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		writeItems(w)
	}))
	defer srv.Close()
	c := itemsConnector(t, "  authentication: {type: none}", "      cacheTTL: 1m\n")
	e := newExecutor()
	conn := execution.Connection{ID: "ds", Config: map[string]any{"baseURL": srv.URL}}
	for i := range 3 {
		tr := execution.TimeRange{From: anchor.Add(time.Duration(i) * time.Minute), To: anchor.Add(time.Hour)}
		if _, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listItems", TimeRange: tr}); err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("calls = %d: a capability without time bindings should share one entry", calls.Load())
	}
}
