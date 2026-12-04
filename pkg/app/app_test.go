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
	"net/url"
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
	return newHarnessWith(t, nil)
}

func newHarnessWith(t *testing.T, discoveryURLs URLAllowlist) *harness {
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

		DiscoveryURLs: discoveryURLs,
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
	status, body = h.call("Viewer", http.MethodGet, "/connectors", nil)
	if status != http.StatusOK {
		t.Fatalf("list: %d %s", status, body)
	}
	var list []connectorSummary
	if err := json.Unmarshal(body, &list); err != nil || len(list) != 1 {
		t.Fatalf("list: %v %s", err, body)
	}
	if len(list[0].CapabilityIndex) != list[0].Capabilities || list[0].Capabilities == 0 {
		t.Errorf("capability index %+v does not match %d enabled capabilities", list[0].CapabilityIndex, list[0].Capabilities)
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

func TestDiscoveryFromURL(t *testing.T) {
	doc, err := fs.ReadFile(examples.FS, "deployments/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("credentials were sent with the document request")
		}
		switch r.URL.Path {
		case "/specs/deployments.json":
			_, _ = w.Write(doc)
		case "/specs/redirect":
			http.Redirect(w, r, "/private/spec.json", http.StatusFound)
		case "/specs/large.json":
			_, _ = w.Write(make([]byte, 6<<20))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	discover := func(h *harness, u string) (int, []byte) {
		return h.call("Editor", http.MethodPost, "/discovery/openapi",
			map[string]any{"provider": "openapi", "source": map[string]string{"type": "url", "url": u}})
	}

	if status, body := discover(newHarness(t), srv.URL+"/specs/deployments.json"); status != http.StatusBadRequest || !strings.Contains(string(body), "not enabled") {
		t.Fatalf("disabled: %d %s", status, body)
	}

	allow, err := ParseURLAllowlist(srv.URL + "/specs/")
	if err != nil {
		t.Fatal(err)
	}
	h := newHarnessWith(t, allow)
	status, body := discover(h, srv.URL+"/specs/deployments.json")
	if status != http.StatusOK {
		t.Fatalf("discover: %d %s", status, body)
	}
	var res struct {
		Draft struct {
			Discovery struct{ Source string } `json:"discovery"`
		} `json:"connectorDraft"`
	}
	if err := json.Unmarshal(body, &res); err != nil || res.Draft.Discovery.Source != srv.URL+"/specs/deployments.json" {
		t.Fatalf("provenance: %v %+v", err, res.Draft.Discovery)
	}

	for name, tc := range map[string]struct{ url, want string }{
		"outside the prefix": {srv.URL + "/private/spec.json", "approved discovery URLs"},
		"path traversal":     {srv.URL + "/specs/../private/spec.json", "approved discovery URLs"},
		"redirect outside":   {srv.URL + "/specs/redirect", "approved discovery URLs"},
		"not found":          {srv.URL + "/specs/missing.json", "HTTP 404"},
		"too large":          {srv.URL + "/specs/large.json", "larger than"},
		"credentials in URL": {strings.Replace(srv.URL, "http://", "http://u:p@", 1) + "/specs/deployments.json", "approved discovery URLs"},
		"metadata address":   {"http://169.254.169.254/specs/x", "approved discovery URLs"},
	} {
		t.Run(name, func(t *testing.T) {
			status, body := discover(h, tc.url)
			if status != http.StatusBadRequest || !strings.Contains(string(body), tc.want) {
				t.Fatalf("%d %s", status, body)
			}
		})
	}
	if status, _ := h.call("Viewer", http.MethodPost, "/discovery/openapi", nil); status != http.StatusForbidden {
		t.Fatalf("viewer: %d", status)
	}
}

func TestURLAllowlist(t *testing.T) {
	l, err := ParseURLAllowlist("https://specs.example.com/apis/, https://api.example.com/openapi.json, ftp://x, https://u:p@h/")
	if err == nil || len(l) != 2 {
		t.Fatalf("got %d prefixes, err %v", len(l), err)
	}
	for u, want := range map[string]bool{
		"https://specs.example.com/apis/orders.yaml":    true,
		"https://SPECS.example.com/apis/v1/orders.yaml": true,
		"https://specs.example.com/apis":                false,
		"https://specs.example.com/apisx/orders.yaml":   false,
		"http://specs.example.com/apis/orders.yaml":     false,
		"https://specs.example.com/apis/%2e%2e/secret":  false,
		"https://api.example.com/openapi.json":          true,
		"https://api.example.com/openapi.json.bak":      false,
		"https://api.example.com:8443/openapi.json":     false,
	} {
		parsed, _ := url.Parse(u)
		if got := l.Allows(parsed); got != want {
			t.Errorf("Allows(%s) = %v, want %v", u, got, want)
		}
	}
}

func TestExplain(t *testing.T) {
	h := newHarness(t)
	if status, body := h.call("Editor", http.MethodPost, "/connectors/import", map[string]string{"content": exampleConnector(t)}); status != http.StatusCreated {
		t.Fatalf("import: %d %s", status, body)
	}
	status, body := h.call("Editor", http.MethodPost, "/connectors/order-management/explain", map[string]any{
		"capabilityId": "listOrders",
		"parameters":   map[string]any{"status": "failed"},
		"config":       map[string]any{"baseURL": "https://orders.example.com"},
	})
	if status != http.StatusOK {
		t.Fatalf("explain: %d %s", status, body)
	}
	var res struct {
		Plan struct {
			URL           string `json:"url"`
			NetworkPolicy string `json:"networkPolicy"`
		} `json:"plan"`
	}
	if err := json.Unmarshal(body, &res); err != nil || !strings.HasPrefix(res.Plan.URL, "https://orders.example.com/orders?") || res.Plan.NetworkPolicy != "allowed" {
		t.Fatalf("%v %s", err, body)
	}
	if status, _ := h.call("Viewer", http.MethodPost, "/connectors/order-management/explain", map[string]any{}); status != http.StatusForbidden {
		t.Fatalf("viewer: %d", status)
	}
}

func TestRediscover(t *testing.T) {
	h := newHarness(t)
	if status, body := h.call("Editor", http.MethodPost, "/connectors/import", map[string]string{"content": exampleConnector(t)}); status != http.StatusCreated {
		t.Fatalf("import: %d %s", status, body)
	}
	rediscover := func(file string) (int, []byte) {
		doc, err := fs.ReadFile(examples.FS, file)
		if err != nil {
			t.Fatal(err)
		}
		return h.call("Editor", http.MethodPost, "/connectors/order-management/rediscover",
			map[string]any{"source": map[string]string{"type": "document", "content": string(doc)}})
	}
	type response struct {
		Comparison struct {
			Breaking int      `json:"breaking"`
			Added    []string `json:"added"`
		} `json:"comparison"`
		NewCapabilities []struct {
			ID string `json:"id"`
		} `json:"newCapabilities"`
	}
	// A different API: every existing operation disappears.
	status, body := rediscover("deployments/openapi.json")
	if status != http.StatusOK {
		t.Fatalf("rediscover: %d %s", status, body)
	}
	r := decodeInto[response](t, body)
	if r.Comparison.Breaking == 0 || len(r.NewCapabilities) == 0 || len(r.NewCapabilities) != len(r.Comparison.Added) {
		t.Fatalf("%s", body)
	}
	// The connector's own document reports no removed operations.
	status, body = rediscover("order-management/openapi.yaml")
	if status != http.StatusOK || strings.Contains(string(body), "is no longer in the document") {
		t.Fatalf("%d %s", status, body)
	}
	if status, body := h.call("Viewer", http.MethodGet, "/discovery/providers", nil); status != http.StatusOK || !strings.Contains(string(body), `"openapi"`) {
		t.Fatalf("providers: %d %s", status, body)
	}
	if status, _ := h.call("Editor", http.MethodPost, "/discovery/graphql", map[string]any{}); status != http.StatusBadRequest {
		t.Fatalf("unknown provider: %d", status)
	}
}
