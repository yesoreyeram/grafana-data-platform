package execution_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

func TestSSRFDestinationsAreDenied(t *testing.T) {
	c := connector(t, "order-management/connector.yaml")
	e := execution.New(execution.Options{Network: policy.Network{AllowHTTP: true}})
	for _, base := range []string{
		"http://127.0.0.1:9",
		"http://localhost:9",
		"http://10.0.0.1",
		"http://192.168.1.1",
		"http://169.254.169.254/latest/meta-data",
		"http://[::1]:9",
		"http://[::ffff:127.0.0.1]:9",
		"http://0.0.0.0:9",
		"http://100.100.100.200",
	} {
		t.Run(base, func(t *testing.T) {
			conn := execution.Connection{Config: map[string]any{"baseURL": base}, Secrets: map[string]string{"apiToken": "t"}}
			_, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders"})
			_ = expectCategory(t, err, execution.CategoryNetworkPolicy)
		})
	}
}

func TestMetadataBlockedEvenWhenPrivateAllowed(t *testing.T) {
	c := connector(t, "order-management/connector.yaml")
	e := execution.New(execution.Options{Network: policy.Network{AllowHTTP: true, AllowPrivate: true, PrivateHosts: []string{"169.254.169.254"}}})
	conn := execution.Connection{Config: map[string]any{"baseURL": "http://169.254.169.254"}, Secrets: map[string]string{"apiToken": "t"}}
	_, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryNetworkPolicy)
}

func TestSchemeRestrictions(t *testing.T) {
	c := connector(t, "order-management/connector.yaml")
	e := execution.New(execution.Options{Network: policy.Network{}})
	for _, base := range []string{"http://example.com", "file:///etc/passwd", "gopher://example.com", "https://user:pass@example.com"} {
		conn := execution.Connection{Config: map[string]any{"baseURL": base}, Secrets: map[string]string{"apiToken": "t"}}
		_, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listOrders"})
		if err == nil {
			t.Fatalf("%s: expected error", base)
		}
		cat := execution.AsError(err).Category
		if cat != execution.CategoryNetworkPolicy && cat != execution.CategoryConfiguration {
			t.Fatalf("%s: unexpected category %s", base, cat)
		}
	}
}

func TestRedirectsToOtherHostsAreRejected(t *testing.T) {
	var leaked atomic.Bool
	evil := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			leaked.Store(true)
		}
		_, _ = w.Write([]byte(`{"orders":[]}`))
	}))
	defer evil.Close()
	// "localhost" and "127.0.0.1" are different hosts as far as the connection is concerned.
	evilURL, _ := url.Parse(evil.URL)
	evilURL.Host = "localhost:" + evilURL.Port()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, evilURL.String()+"/orders", http.StatusFound)
	}))
	defer origin.Close()

	e := execution.New(execution.Options{Network: policy.Network{AllowHTTP: true, PrivateHosts: []string{"127.0.0.1", "localhost"}}})
	_, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), ordersConn(origin), execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryNetworkPolicy)
	if leaked.Load() {
		t.Fatal("credentials were forwarded to another host")
	}
}

func TestCredentialsStrippedOnAllowedCrossHostRedirect(t *testing.T) {
	var leaked atomic.Bool
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			leaked.Store(true)
		}
		_, _ = w.Write([]byte(`{"orders":[]}`))
	}))
	defer other.Close()
	otherURL, _ := url.Parse(other.URL)
	otherURL.Host = "localhost:" + otherURL.Port()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, otherURL.String()+"/orders", http.StatusFound)
	}))
	defer origin.Close()

	c := connector(t, "order-management/connector.yaml")
	c.Connection.AllowedHosts = []string{otherURL.Host}
	e := execution.New(execution.Options{Network: policy.Network{AllowHTTP: true, PrivateHosts: []string{"127.0.0.1", "localhost"}}})
	if _, err := e.Execute(context.Background(), c, ordersConn(origin), execution.Invocation{CapabilityID: "listOrders"}); err != nil {
		t.Fatal(err)
	}
	if leaked.Load() {
		t.Fatal("credentials must not follow a redirect to a different host")
	}
}

func TestAPIKeyHeaderAndConstantsCannotInjectHeaders(t *testing.T) {
	var got http.Header
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Clone()
		_, _ = w.Write([]byte(`[]`))
	}))
	defer srv.Close()
	c := connector(t, "deployments/connector.yaml")
	e := execution.New(execution.Options{Network: localPolicy})
	conn := execution.Connection{Config: map[string]any{"baseURL": srv.URL}, Secrets: map[string]string{"apiKey": mockapi.DeploymentsKey}}
	if _, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listServices"}); err != nil {
		t.Fatal(err)
	}
	if got.Get("X-API-Key") != mockapi.DeploymentsKey || got.Get("Authorization") != "" {
		t.Fatalf("unexpected headers %v", got)
	}

	conn.Secrets["apiKey"] = "abc\r\nX-Evil: 1"
	_, err := e.Execute(context.Background(), c, conn, execution.Invocation{CapabilityID: "listServices"})
	_ = expectCategory(t, err, execution.CategoryAuthentication)
}

func TestErrorsNeverContainSecrets(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(401)
		_, _ = w.Write([]byte(r.Header.Get("Authorization")))
	}))
	defer srv.Close()
	e := execution.New(execution.Options{Network: localPolicy})
	conn := ordersConn(srv)
	conn.Secrets["apiToken"] = "super-secret-value"
	_, err := e.Execute(context.Background(), connector(t, "order-management/connector.yaml"), conn, execution.Invocation{CapabilityID: "listOrders"})
	if err == nil || strings.Contains(err.Error(), "super-secret-value") {
		t.Fatalf("error leaked a secret: %v", err)
	}
}

func TestWriteOperationsRefused(t *testing.T) {
	c := connector(t, "order-management/connector.yaml")
	c.Capabilities[0].Execution.Method = "DELETE"
	e := execution.New(execution.Options{Network: localPolicy})
	_, err := e.Execute(context.Background(), c, execution.Connection{Config: map[string]any{"baseURL": "http://127.0.0.1:1"}}, execution.Invocation{CapabilityID: "listOrders"})
	_ = expectCategory(t, err, execution.CategoryAuthorization)
	_ = spec.FormatTable
}
