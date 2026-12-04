package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/observability"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/registry"
)

type harness struct {
	t   *testing.T
	app *App
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	store, err := registry.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	f := NewFactory(Dependencies{
		Registry: store,
		Network:  policy.Network{AllowHTTP: true, PrivateHosts: []string{"127.0.0.1"}},
		Logger:   slog.New(slog.NewTextHandler(io.Discard, nil)),
		Metrics:  observability.NewMetrics(prometheus.NewRegistry()),
	})
	inst, err := f(context.Background(), backend.AppInstanceSettings{})
	if err != nil {
		t.Fatal(err)
	}
	a := inst.(*App)
	t.Cleanup(a.Dispose)
	return &harness{t: t, app: a}
}

type sender struct{ resp *backend.CallResourceResponse }

func (s *sender) Send(r *backend.CallResourceResponse) error { s.resp = r; return nil }

// call sends a resource request as a user with the given role in org 1.
func (h *harness) call(role, method, path string, body any) (int, []byte) {
	h.t.Helper()
	var b []byte
	switch v := body.(type) {
	case nil:
	case string:
		b = []byte(v)
	default:
		b, _ = json.Marshal(v)
	}
	var user *backend.User
	if role != "" {
		user = &backend.User{Login: strings.ToLower(role), Role: role}
	}
	s := &sender{}
	u := strings.SplitN(path, "?", 2)
	req := &backend.CallResourceRequest{
		PluginContext: backend.PluginContext{Namespace: "default", User: user},
		Method:        method, Path: strings.TrimPrefix(u[0], "/"), URL: path, Body: b,
		Headers: map[string][]string{"Content-Type": {"application/json"}},
	}
	if err := h.app.CallResource(context.Background(), req, s); err != nil {
		h.t.Fatal(err)
	}
	return s.resp.Status, s.resp.Body
}

func decodeInto[T any](t *testing.T, b []byte) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatalf("%v: %s", err, b)
	}
	return v
}

func exampleConnector(t *testing.T) string {
	b, err := fs.ReadFile(examples.FS, "order-management/connector.yaml")
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRoleGuard(t *testing.T) {
	h := newHarness(t)
	cases := []struct {
		role, method, path string
		want               int
	}{
		{"", http.MethodGet, "/connectors", http.StatusUnauthorized},
		{"None", http.MethodGet, "/connectors", http.StatusForbidden},
		{"Viewer", http.MethodGet, "/connectors", http.StatusOK},
		{"Viewer", http.MethodPost, "/connectors/import", http.StatusForbidden},
		{"Viewer", http.MethodPost, "/discovery/openapi", http.StatusForbidden},
		{"Editor", http.MethodPost, "/connectors/x/publish", http.StatusForbidden},
		{"Editor", http.MethodDelete, "/connectors/x", http.StatusForbidden},
		{"Admin", http.MethodDelete, "/connectors/x", http.StatusNotFound},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("%s %s %s", tc.role, tc.method, tc.path), func(t *testing.T) {
			if got, body := h.call(tc.role, tc.method, tc.path, "{}"); got != tc.want {
				t.Fatalf("status %d, want %d: %s", got, tc.want, body)
			}
		})
	}
}

func TestLifecycle(t *testing.T) {
	h := newHarness(t)

	status, body := h.call("Editor", http.MethodPost, "/connectors/import", map[string]string{"content": exampleConnector(t)})
	if status != http.StatusCreated {
		t.Fatalf("import: %d %s", status, body)
	}
	d := decodeInto[connectorDetail](t, body)
	if d.Status != "validated" || d.DraftRevision != 1 {
		t.Fatalf("unexpected detail: status=%s rev=%d", d.Status, d.DraftRevision)
	}

	// Concurrent edits: a stale revision is a conflict.
	d.Draft.Metadata.Description = "edited"
	status, body = h.call("Editor", http.MethodPut, "/connectors/order-management/draft", map[string]any{"definition": d.Draft, "revision": 1})
	if status != http.StatusOK {
		t.Fatalf("update: %d %s", status, body)
	}
	if status, _ = h.call("Editor", http.MethodPut, "/connectors/order-management/draft", map[string]any{"definition": d.Draft, "revision": 1}); status != http.StatusConflict {
		t.Fatalf("stale update: %d, want 409", status)
	}

	// Publish creates an immutable version; republishing the same version with
	// different content is refused.
	status, body = h.call("Admin", http.MethodPost, "/connectors/order-management/publish", map[string]string{"version": "1.0.0"})
	if status != http.StatusOK {
		t.Fatalf("publish: %d %s", status, body)
	}
	status, body = h.call("Admin", http.MethodGet, "/connectors/order-management/versions/1.0.0", nil)
	if status != http.StatusOK || !strings.Contains(string(body), `"checksum":"sha256:`) {
		t.Fatalf("get version: %d %s", status, body)
	}
	if status, _ = h.call("Admin", http.MethodPost, "/connectors/order-management/publish", map[string]string{"version": "0.9.0"}); status < 400 {
		t.Fatalf("publishing a lower version succeeded: %d", status)
	}

	// Published connectors cannot be deleted, only deprecated or archived.
	if status, _ = h.call("Admin", http.MethodDelete, "/connectors/order-management", nil); status < 400 {
		t.Fatalf("deleting a published connector succeeded: %d", status)
	}
	status, body = h.call("Admin", http.MethodPost, "/connectors/order-management/lifecycle", map[string]string{"action": "deprecate"})
	if status != http.StatusOK || decodeInto[connectorDetail](t, body).Status != "deprecated" {
		t.Fatalf("deprecate: %d %s", status, body)
	}

	// Export round-trips as YAML.
	status, body = h.call("Viewer", http.MethodGet, "/connectors/order-management/export?format=yaml&version=1.0.0", nil)
	if status != http.StatusOK || !strings.Contains(string(body), "apiVersion: studio.grafana.io/v1alpha1") {
		t.Fatalf("export: %d %s", status, body)
	}

	// Activity records the audit trail without secrets.
	status, body = h.call("Viewer", http.MethodGet, "/activity", nil)
	for _, want := range []string{"definition.imported", "draft.updated", "connector.published", "connector.deprecated"} {
		if !strings.Contains(string(body), want) {
			t.Fatalf("activity is missing %s: %d %s", want, status, body)
		}
	}
}

func TestPreviewUsesTransientSecrets(t *testing.T) {
	h := newHarness(t)
	srv := httptest.NewServer(mockapi.OrdersHandler(mockapi.Generate(time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC))))
	t.Cleanup(srv.Close)
	if status, body := h.call("Editor", http.MethodPost, "/connectors/import", map[string]string{"content": exampleConnector(t)}); status != http.StatusCreated {
		t.Fatalf("import: %d %s", status, body)
	}
	preview := func(token string) previewResponse {
		status, body := h.call("Editor", http.MethodPost, "/connectors/order-management/preview", map[string]any{
			"capabilityId": "listOrders",
			"config":       map[string]any{"baseURL": srv.URL},
			"secrets":      map[string]string{"apiToken": token},
		})
		if status != http.StatusOK {
			t.Fatalf("preview: %d %s", status, body)
		}
		if strings.Contains(string(body), token) {
			t.Fatal("the response echoes the secret")
		}
		return decodeInto[previewResponse](t, body)
	}
	if r := preview(mockapi.OrdersToken); !r.OK || r.Stats.Rows == 0 {
		t.Fatalf("expected rows, got %+v", r.Error)
	}
	if r := preview("wrong-token"); r.OK || r.Error.Category != "authentication" {
		t.Fatalf("expected authentication error, got %+v", r.Error)
	}
	// The draft does not change and the stored record holds no secret.
	_, body := h.call("Viewer", http.MethodGet, "/connectors/order-management", nil)
	if strings.Contains(string(body), mockapi.OrdersToken) {
		t.Fatal("the secret was persisted")
	}
}

func TestDiscoveryAndCreate(t *testing.T) {
	h := newHarness(t)
	doc, err := fs.ReadFile(examples.FS, "deployments/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	status, body := h.call("Editor", http.MethodPost, "/discovery/openapi", map[string]any{"provider": "openapi", "source": map[string]string{"type": "document", "content": string(doc)}})
	if status != http.StatusOK {
		t.Fatalf("discover: %d %s", status, body)
	}
	var res struct {
		Draft json.RawMessage `json:"connectorDraft"`
	}
	if err := json.Unmarshal(body, &res); err != nil {
		t.Fatal(err)
	}
	status, body = h.call("Editor", http.MethodPost, "/connectors", fmt.Sprintf(`{"definition":%s}`, res.Draft))
	if status != http.StatusCreated {
		t.Fatalf("create: %d %s", status, body)
	}
	if status, _ = h.call("Editor", http.MethodPost, "/connectors", fmt.Sprintf(`{"definition":%s}`, res.Draft)); status != http.StatusConflict {
		t.Fatalf("duplicate create: %d, want 409", status)
	}
}

func TestOrgIDFromNamespace(t *testing.T) {
	cases := map[string]int64{"default": 1, "org-7": 7, "stacks-123": 1, "org-x": 0, "org-0": 0}
	for ns, want := range cases {
		if got := orgID(backend.PluginContext{Namespace: ns}); got != want {
			t.Errorf("orgID(%q) = %d, want %d", ns, got, want)
		}
	}
	if got := orgID(backend.PluginContext{OrgID: 3}); got != 3 { //nolint:staticcheck // legacy field
		t.Errorf("legacy OrgID = %d, want 3", got)
	}
}
