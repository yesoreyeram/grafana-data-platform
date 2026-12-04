package execution_test

import (
	"context"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

var anchor = time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

// localPolicy allows the loopback test servers explicitly, as an operator would.
var localPolicy = policy.Network{AllowHTTP: true, PrivateHosts: []string{"127.0.0.1"}}

func connector(t *testing.T, name string) *spec.Connector {
	t.Helper()
	b, err := fs.ReadFile(examples.FS, name)
	if err != nil {
		t.Fatal(err)
	}
	c, diags, err := spec.Prepare(b)
	if err != nil || diags.HasErrors() {
		t.Fatalf("%v %v", err, diags.Err())
	}
	return c
}

func column(t *testing.T, r *execution.Result, name string) []any {
	t.Helper()
	for _, c := range r.Columns {
		if c.Name == name {
			return c.Values
		}
	}
	t.Fatalf("column %q not found", name)
	return nil
}

func expectCategory(t *testing.T, err error, cat execution.Category) *execution.Error {
	t.Helper()
	if err == nil {
		t.Fatalf("expected %s error, got nil", cat)
	}
	xe := execution.AsError(err)
	if xe.Category != cat {
		t.Fatalf("expected %s error, got %s: %s", cat, xe.Category, xe.Message)
	}
	return xe
}

func ordersServer(t *testing.T) *httptest.Server {
	srv := httptest.NewServer(mockapi.OrdersHandler(mockapi.Generate(anchor)))
	t.Cleanup(srv.Close)
	return srv
}

func ordersConn(srv *httptest.Server) execution.Connection {
	return execution.Connection{Config: map[string]any{"baseURL": srv.URL}, Secrets: map[string]string{"apiToken": mockapi.OrdersToken}}
}

func TestListOrders(t *testing.T) {
	srv := ordersServer(t)
	e := execution.New(execution.Options{Network: localPolicy})
	res, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), ordersConn(srv),
		execution.Invocation{CapabilityID: "listOrders", Parameters: map[string]any{"status": "failed", "limit": "25"}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows() != 25 {
		t.Fatalf("rows = %d", res.Rows())
	}
	for _, s := range column(t, res, "status") {
		if s != "failed" {
			t.Fatalf("unexpected status %v", s)
		}
	}
	if _, ok := column(t, res, "created_at")[0].(time.Time); !ok {
		t.Fatal("created_at must be a time")
	}
	if _, ok := column(t, res, "amount")[0].(float64); !ok {
		t.Fatal("amount must be float64")
	}
	if res.Stats.Requests != 1 || res.Stats.LastStatus != 200 || len(res.Stats.Phases) == 0 {
		t.Fatalf("stats: %+v", res.Stats)
	}
}

func TestTimeRangeBinding(t *testing.T) {
	srv := ordersServer(t)
	e := execution.New(execution.Options{Network: localPolicy})
	res, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), ordersConn(srv),
		execution.Invocation{CapabilityID: "orderTimeseries", TimeRange: execution.TimeRange{From: anchor.Add(-6 * time.Hour), To: anchor}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Format != spec.FormatTimeSeries || res.Rows() == 0 || res.Rows() > 7 {
		t.Fatalf("format %s rows %d", res.Format, res.Rows())
	}
}

func TestPathParameterEscaping(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.EscapedPath()
		_, _ = w.Write([]byte(`{"id":"x","status":"ok"}`))
	}))
	defer srv.Close()
	e := execution.New(execution.Options{Network: localPolicy})
	c := connector(t, "order-management/connector.yaml")
	_, err := e.Execute(context.Background(), c, ordersConn(srv), execution.Invocation{CapabilityID: "getOrder", Parameters: map[string]any{"orderId": "../admin?x=1#y"}})
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/orders/..%2Fadmin%3Fx=1%23y" {
		t.Fatalf("path was not escaped: %s", gotPath)
	}
	_, err = e.Execute(context.Background(), c, ordersConn(srv), execution.Invocation{CapabilityID: "getOrder", Parameters: map[string]any{"orderId": ".."}})
	_ = expectCategory(t, err, execution.CategoryValidation)
}

func TestValidationErrors(t *testing.T) {
	srv := ordersServer(t)
	e := execution.New(execution.Options{Network: localPolicy})
	c := connector(t, "order-management/connector.yaml")
	for name, inv := range map[string]execution.Invocation{
		"bad enum":        {CapabilityID: "listOrders", Parameters: map[string]any{"status": "stolen"}},
		"out of range":    {CapabilityID: "listOrders", Parameters: map[string]any{"limit": 5000}},
		"unknown param":   {CapabilityID: "listOrders", Parameters: map[string]any{"url": "http://evil"}},
		"missing require": {CapabilityID: "getOrder"},
		"unknown cap":     {CapabilityID: "deleteEverything"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := e.Execute(context.Background(), c, ordersConn(srv), inv)
			_ = expectCategory(t, err, execution.CategoryValidation)
		})
	}
}

func TestAuthenticationErrors(t *testing.T) {
	srv := ordersServer(t)
	e := execution.New(execution.Options{Network: localPolicy})
	c := connector(t, "order-management/connector.yaml")
	conn := ordersConn(srv)
	conn.Secrets = map[string]string{"apiToken": "wrong"}
	_, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders"})
	xe := expectCategory(t, err, execution.CategoryAuthentication)
	if xe.Status != 401 || strings.Contains(xe.Error(), "wrong") {
		t.Fatalf("unexpected error %v", xe)
	}
	conn.Secrets = nil
	_, err = e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryAuthentication)
}

func TestDeploymentsPaginationAndUnixTime(t *testing.T) {
	srv := httptest.NewServer(mockapi.DeploymentsHandler(mockapi.Generate(anchor)))
	defer srv.Close()
	e := execution.New(execution.Options{Network: localPolicy})
	c := connector(t, "deployments/connector.yaml")
	conn := execution.Connection{Config: map[string]any{"baseURL": srv.URL + "/v1"}, Secrets: map[string]string{"apiKey": mockapi.DeploymentsKey}}

	res, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listDeployments"})
	if err != nil {
		t.Fatal(err)
	}
	// 240 deployments in pages of 100: three requests.
	if res.Rows() != 240 || res.Stats.Requests != 3 || res.Truncated {
		t.Fatalf("rows %d requests %d truncated %v", res.Rows(), res.Stats.Requests, res.Truncated)
	}
	ts := column(t, res, "deployed_at")[0].(time.Time)
	if ts.After(anchor) || ts.Before(anchor.Add(-15*24*time.Hour)) {
		t.Fatalf("unix timestamp converted incorrectly: %v", ts)
	}

	conn.Limits.MaxRows = 150
	res, err = e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listDeployments"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows() != 150 || !res.Truncated {
		t.Fatalf("expected truncation to 150 rows, got %d", res.Rows())
	}

	conn.Limits.MaxRows = 0
	res, err = e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listIncidents", Parameters: map[string]any{"service": "checkout", "severity": []any{"sev1", "sev2", "sev3"}}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows() != 10 || res.Stats.Requests != 3 {
		t.Fatalf("cursor pagination: rows %d requests %d", res.Rows(), res.Stats.Requests)
	}
}

func TestContractViolation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"orders":[{"id":"1","status":"ok","created_at":"not a time"}]}`))
	}))
	defer srv.Close()
	e := execution.New(execution.Options{Network: localPolicy})
	_, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), ordersConn(srv), execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryContract)
}

func TestUpstreamErrors(t *testing.T) {
	cases := map[string]struct {
		handler http.HandlerFunc
		cat     execution.Category
	}{
		"malformed json": {func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"orders":[`)) }, execution.CategoryParsing},
		"server error": {func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(500)
			_, _ = w.Write([]byte(`{"error":"secret internal detail"}`))
		}, execution.CategoryUpstream},
		"rate limit": {func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Retry-After", "30")
			w.WriteHeader(429)
		}, execution.CategoryRateLimit},
		"forbidden": {func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(403) }, execution.CategoryAuthorization},
		"oversized": {func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"orders":"` + strings.Repeat("x", 6<<20) + `"}`))
		}, execution.CategoryResourceLimit},
		"slow": {func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
		}, execution.CategoryTimeout},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(tc.handler)
			defer srv.Close()
			e := execution.New(execution.Options{Network: localPolicy})
			conn := ordersConn(srv)
			conn.Limits.Timeout = 300 * time.Millisecond
			_, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), conn, execution.Invocation{CapabilityID: "listOrders"})
			xe := expectCategory(t, err, tc.cat)
			if strings.Contains(xe.Error(), "secret internal detail") {
				t.Fatal("response bodies must not leak into errors")
			}
		})
	}
}

func TestCancellation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(100 * time.Millisecond); cancel() }()
	e := execution.New(execution.Options{Network: localPolicy})
	start := time.Now()
	_, err := e.Execute(ctx, connector(t, "order-management/connector.yaml"), ordersConn(srv), execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryCanceled)
	if time.Since(start) > 2*time.Second {
		t.Fatal("cancellation was not propagated")
	}
}
