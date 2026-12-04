package datasource

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/data"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

var (
	anchor      = time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC)
	localPolicy = policy.Network{AllowHTTP: true, PrivateHosts: []string{"127.0.0.1"}}
)

func loadConnector(t *testing.T, name string) *spec.Connector {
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

type instanceOpts struct {
	checksum string
	secrets  map[string]string
}

func newInstance(t *testing.T, c *spec.Connector, baseURL string, o instanceOpts) *Datasource {
	t.Helper()
	sum := o.checksum
	if sum == "" {
		var err error
		if sum, err = spec.Checksum(c); err != nil {
			t.Fatal(err)
		}
	}
	jd, err := json.Marshal(Settings{Connector: c, ConnectorChecksum: sum, Config: map[string]any{"baseURL": baseURL}})
	if err != nil {
		t.Fatal(err)
	}
	f := NewFactory(Dependencies{Network: localPolicy, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Metrics: execution.NopRecorder{}})
	inst, err := f(context.Background(), backend.DataSourceInstanceSettings{UID: "test", JSONData: jd, DecryptedSecureJSONData: o.secrets})
	if err != nil {
		t.Fatal(err)
	}
	ds := inst.(*Datasource)
	t.Cleanup(ds.Dispose)
	return ds
}

func ordersInstance(t *testing.T, o instanceOpts) *Datasource {
	srv := httptest.NewServer(mockapi.OrdersHandler(mockapi.Generate(anchor)))
	t.Cleanup(srv.Close)
	if o.secrets == nil {
		o.secrets = map[string]string{"apiToken": mockapi.OrdersToken}
	}
	return newInstance(t, loadConnector(t, "order-management/connector.yaml"), srv.URL, o)
}

func runQuery(t *testing.T, ds *Datasource, operation string, params map[string]any) backend.DataResponse {
	t.Helper()
	q, _ := json.Marshal(Query{Operation: operation, Parameters: params})
	resp, err := ds.QueryData(context.Background(), &backend.QueryDataRequest{Queries: []backend.DataQuery{{
		RefID: "A", JSON: q, TimeRange: backend.TimeRange{From: anchor.Add(-6 * time.Hour), To: anchor},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	return resp.Responses["A"]
}

func TestQueryDataTable(t *testing.T) {
	ds := ordersInstance(t, instanceOpts{})
	r := runQuery(t, ds, "listOrders", map[string]any{"status": "completed"})
	if r.Error != nil {
		t.Fatal(r.Error)
	}
	f := r.Frames[0]
	if f.Rows() == 0 {
		t.Fatal("expected rows")
	}
	if f.RefID != "A" {
		t.Fatalf("refId %q", f.RefID)
	}
	idx := -1
	for i, fld := range f.Fields {
		if fld.Name == "status" {
			idx = i
		}
	}
	if idx < 0 {
		t.Fatal("status field missing")
	}
	for i := 0; i < f.Rows(); i++ {
		v, _ := f.Fields[idx].ConcreteAt(i)
		if v != "completed" {
			t.Fatalf("row %d status %v", i, v)
		}
	}
}

func TestQueryDataTimeSeries(t *testing.T) {
	ds := ordersInstance(t, instanceOpts{})
	r := runQuery(t, ds, "orderTimeseries", nil)
	if r.Error != nil {
		t.Fatal(r.Error)
	}
	f := r.Frames[0]
	if f.Rows() == 0 || f.Fields[0].Type() != data.FieldTypeNullableTime && f.Fields[0].Type() != data.FieldTypeTime {
		t.Fatalf("expected a time field first, got %v", f.Fields[0].Type())
	}
	var prev time.Time
	for i := 0; i < f.Rows(); i++ {
		v, ok := f.Fields[0].ConcreteAt(i)
		if !ok {
			continue
		}
		ts := v.(time.Time)
		if ts.Before(prev) {
			t.Fatal("time series must be sorted ascending")
		}
		prev = ts
	}
}

func TestQueryDataErrors(t *testing.T) {
	t.Run("unknown operation", func(t *testing.T) {
		r := runQuery(t, ordersInstance(t, instanceOpts{}), "dropTables", nil)
		if r.Error == nil {
			t.Fatal("expected error")
		}
	})
	t.Run("invalid parameter", func(t *testing.T) {
		r := runQuery(t, ordersInstance(t, instanceOpts{}), "listOrders", map[string]any{"status": "exploded"})
		if r.Error == nil || r.Status != backend.StatusBadRequest {
			t.Fatalf("expected bad request, got %v %v", r.Status, r.Error)
		}
	})
	t.Run("bad credentials are downstream errors", func(t *testing.T) {
		r := runQuery(t, ordersInstance(t, instanceOpts{secrets: map[string]string{"apiToken": "wrong"}}), "listOrders", nil)
		if r.Error == nil || r.ErrorSource != backend.ErrorSourceDownstream {
			t.Fatalf("expected downstream error, got %v (%v)", r.Error, r.ErrorSource)
		}
	})
	t.Run("checksum mismatch fails closed", func(t *testing.T) {
		ds := ordersInstance(t, instanceOpts{checksum: "sha256:0000"})
		r := runQuery(t, ds, "listOrders", nil)
		if r.Error == nil || !strings.Contains(r.Error.Error(), "checksum") {
			t.Fatalf("expected checksum error, got %v", r.Error)
		}
		h, _ := ds.CheckHealth(context.Background(), &backend.CheckHealthRequest{})
		if h.Status != backend.HealthStatusError {
			t.Fatalf("health status %v", h.Status)
		}
	})
}

func TestCheckHealth(t *testing.T) {
	h, err := ordersInstance(t, instanceOpts{}).CheckHealth(context.Background(), &backend.CheckHealthRequest{})
	if err != nil || h.Status != backend.HealthStatusOk {
		t.Fatalf("health %v %v: %s", err, h.Status, h.Message)
	}
	h, _ = ordersInstance(t, instanceOpts{secrets: map[string]string{"apiToken": "wrong"}}).CheckHealth(context.Background(), &backend.CheckHealthRequest{})
	if h.Status != backend.HealthStatusError {
		t.Fatalf("expected failure with wrong token, got %v", h.Status)
	}
}

func TestCheckHealthIgnoresCache(t *testing.T) {
	c := loadConnector(t, "order-management/connector.yaml")
	cp, ok := c.Capability("listOrders")
	if !ok {
		t.Fatal("listOrders not found")
	}
	if cp.Policy == nil {
		cp.Policy = &spec.Policy{ReadOnly: true}
	}
	cp.Policy.CacheTTL = "1m"
	var hits int
	api := mockapi.OrdersHandler(mockapi.Generate(anchor))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		api.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	ds := newInstance(t, c, srv.URL, instanceOpts{secrets: map[string]string{"apiToken": mockapi.OrdersToken}})
	for range 2 {
		if r := runQuery(t, ds, "listOrders", nil); r.Error != nil {
			t.Fatal(r.Error)
		}
	}
	if hits != 1 {
		t.Fatalf("queries reached the API %d times, want 1 (cached)", hits)
	}
	if h, _ := ds.CheckHealth(context.Background(), &backend.CheckHealthRequest{}); h.Status != backend.HealthStatusOk {
		t.Fatalf("health: %s", h.Message)
	}
	if hits != 2 {
		t.Fatalf("the health check did not reach the API (hits %d)", hits)
	}
}

type captureSender struct{ resp *backend.CallResourceResponse }

func (c *captureSender) Send(r *backend.CallResourceResponse) error { c.resp = r; return nil }

func TestOptionsLookup(t *testing.T) {
	srv := httptest.NewServer(mockapi.DeploymentsHandler(mockapi.Generate(anchor)))
	t.Cleanup(srv.Close)
	c := loadConnector(t, "deployments/connector.yaml")
	ds := newInstance(t, c, srv.URL+"/v1", instanceOpts{secrets: map[string]string{c.Connection.Secrets[0].Name: mockapi.DeploymentsKey}})

	call := func(body string) *backend.CallResourceResponse {
		s := &captureSender{}
		if err := ds.CallResource(context.Background(), &backend.CallResourceRequest{Method: http.MethodPost, Path: "options", Body: []byte(body)}, s); err != nil {
			t.Fatal(err)
		}
		return s.resp
	}
	ok := call(`{"capability":"listServices","valueField":"name","labelField":"name"}`)
	if ok.Status != http.StatusOK {
		t.Fatalf("status %d: %s", ok.Status, ok.Body)
	}
	var opts []Option
	if err := json.Unmarshal(ok.Body, &opts); err != nil || len(opts) == 0 {
		t.Fatalf("options %v %s", err, ok.Body)
	}
	// Dependent lookups: the team narrows the services.
	payments := call(`{"capability":"listServices","valueField":"name","labelField":"name","parameters":{"team":"payments"}}`)
	var filtered []Option
	if err := json.Unmarshal(payments.Body, &filtered); err != nil || len(filtered) == 0 || len(filtered) >= len(opts) {
		t.Fatalf("filtered options %v %s", err, payments.Body)
	}
	// Parameters no declaration maps are ignored.
	other := call(`{"capability":"listServices","valueField":"name","labelField":"name","parameters":{"unknown":"x"}}`)
	var unfiltered []Option
	if err := json.Unmarshal(other.Body, &unfiltered); err != nil || len(unfiltered) != len(opts) {
		t.Fatalf("unfiltered options %v %s", err, other.Body)
	}
	// Capabilities not declared as an options source cannot be called this way.
	denied := call(`{"capability":"listIncidents","valueField":"id"}`)
	if denied.Status != http.StatusBadRequest || !strings.Contains(string(denied.Body), "authorization") {
		t.Fatalf("expected refusal, got %d %s", denied.Status, denied.Body)
	}
}
