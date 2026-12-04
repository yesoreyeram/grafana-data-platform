package spec_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

func load(t *testing.T, name string) *spec.Connector {
	t.Helper()
	b, err := fs.ReadFile(examples.FS, name)
	if err != nil {
		t.Fatal(err)
	}
	c, diags, err := spec.Prepare(b)
	if err != nil {
		t.Fatal(err)
	}
	if diags.HasErrors() {
		t.Fatalf("%s: %v", name, diags.Err())
	}
	return c
}

func TestExampleConnectorsAreValid(t *testing.T) {
	for _, ex := range examples.List {
		c := load(t, ex.Connector)
		if len(c.Capabilities) < 3 {
			t.Errorf("%s: expected several capabilities", ex.ID)
		}
	}
}

func TestRoundTripJSONAndYAML(t *testing.T) {
	c := load(t, "order-management/connector.yaml")
	sum1, _ := spec.Checksum(c)

	js, err := spec.MarshalJSON(c)
	if err != nil {
		t.Fatal(err)
	}
	fromJSON, err := spec.Parse(js)
	if err != nil {
		t.Fatal(err)
	}
	spec.Normalize(fromJSON)
	sum2, _ := spec.Checksum(fromJSON)

	ym, err := spec.MarshalYAML(c)
	if err != nil {
		t.Fatal(err)
	}
	fromYAML, err := spec.Parse(ym)
	if err != nil {
		t.Fatalf("parse exported YAML: %v\n%s", err, ym)
	}
	spec.Normalize(fromYAML)
	sum3, _ := spec.Checksum(fromYAML)
	if sum1 != sum2 || sum1 != sum3 {
		t.Fatalf("checksums differ after round trip: %s %s %s", sum1, sum2, sum3)
	}
}

func TestRejectsUnknownFields(t *testing.T) {
	_, err := spec.Parse([]byte(`{"apiVersion":"studio.grafana.io/v1alpha1","kind":"Connector","metadata":{"id":"x","name":"x"},"script":"rm -rf /"}`))
	if err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected unknown field error, got %v", err)
	}
}

func TestRejectsYAMLAliases(t *testing.T) {
	_, err := spec.Parse([]byte("a: &x [1,2]\nb: *x\n"))
	if err == nil || !strings.Contains(err.Error(), "aliases") {
		t.Fatalf("expected alias error, got %v", err)
	}
}

func TestValidationFindings(t *testing.T) {
	base := func() *spec.Connector {
		return load(t, "order-management/connector.yaml")
	}
	cases := map[string]struct {
		mutate func(c *spec.Connector)
		want   string
	}{
		"write method":  {func(c *spec.Connector) { c.Capabilities[0].Execution.Method = "POST" }, "only GET"},
		"not read-only": {func(c *spec.Connector) { c.Capabilities[0].Policy.ReadOnly = false }, "read-only"},
		"unknown input reference": {func(c *spec.Connector) {
			c.Capabilities[0].Execution.QueryParameters["x"] = spec.Binding{From: "input.missing"}
		}, "unknown input parameter"},
		"secret expression": {func(c *spec.Connector) {
			c.Capabilities[0].Execution.QueryParameters["token"] = spec.Binding{From: "secrets.apiToken"}
		}, "unsupported expression"},
		"forbidden header": {func(c *spec.Connector) {
			c.Capabilities[0].Execution.Headers = map[string]spec.Binding{"Authorization": {Value: "x"}}
		}, "approved request header"},
		"missing path binding": {func(c *spec.Connector) { c.Capabilities[1].Execution.PathParameters = nil }, "missing binding"},
		"path traversal":       {func(c *spec.Connector) { c.Capabilities[0].Execution.Path = "/orders/../admin" }, "relative segments"},
		"undeclared secret":    {func(c *spec.Connector) { c.Connection.Authentication.CredentialRef = "nope" }, "undeclared secret"},
		"timeout too long":     {func(c *spec.Connector) { c.Capabilities[0].Policy.Timeout = "5m" }, "timeout"},
		"duplicate capability": {func(c *spec.Connector) { c.Capabilities[1].ID = c.Capabilities[0].ID }, "duplicate"},
		"bad id":               {func(c *spec.Connector) { c.Metadata.ID = "Bad ID" }, "metadata.id"},
		"wildcard field":       {func(c *spec.Connector) { c.Capabilities[0].Output.Fields[0].Source = "$.items[*].id" }, "single value"},
		"oauth2 without token URL": {func(c *spec.Connector) {
			c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, ClientIDRef: "apiToken", ClientSecretRef: "apiToken"}
		}, "tokenURL: is required"},
		"oauth2 token URL with credentials": {func(c *spec.Connector) {
			c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, ClientIDRef: "apiToken", ClientSecretRef: "apiToken", TokenURL: "https://u:p@idp.example/token"}
		}, "credentials"},
		"oauth2 scope with spaces": {func(c *spec.Connector) {
			c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, ClientIDRef: "apiToken", ClientSecretRef: "apiToken", TokenURL: "/token", Scopes: []string{"a b"}}
		}, "scope"},
		"oauth2 undeclared secret": {func(c *spec.Connector) {
			c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, ClientIDRef: "clientId", ClientSecretRef: "apiToken", TokenURL: "/token"}
		}, "undeclared secret"},
		"rate limit zero":  {func(c *spec.Connector) { c.Connection.RateLimit = &spec.RateLimit{RequestsPerSecond: 0, Burst: 1} }, "requestsPerSecond"},
		"burst too large":  {func(c *spec.Connector) { c.Connection.RateLimit = &spec.RateLimit{RequestsPerSecond: 1, Burst: 1000} }, "burst"},
		"too many retries": {func(c *spec.Connector) { c.Capabilities[0].Policy.Retry = &spec.RetryPolicy{MaxRetries: 9} }, "maxRetries"},
		"timeseries without time": {func(c *spec.Connector) {
			c.Capabilities[0].Output.Format = spec.FormatTimeSeries
			c.Capabilities[0].Output.Fields = c.Capabilities[0].Output.Fields[2:3]
		}, "time field"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			c := base()
			tc.mutate(c)
			err := spec.Validate(c).Err()
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
		})
	}
}

func TestNormalizeAddsBaseURL(t *testing.T) {
	c := &spec.Connector{Metadata: spec.Metadata{ID: "x", Name: "X"}}
	spec.Normalize(c)
	if _, ok := c.Connection.Configuration.Properties["baseURL"]; !ok || !c.Connection.Configuration.IsRequired("baseURL") {
		t.Fatal("baseURL must always be a required configuration property")
	}
}

func FuzzParse(f *testing.F) {
	f.Add([]byte(`{"apiVersion":"studio.grafana.io/v1alpha1"}`))
	f.Add([]byte("metadata:\n  id: x\n"))
	f.Fuzz(func(t *testing.T, data []byte) {
		c, err := spec.Parse(data)
		if err != nil {
			return
		}
		spec.Normalize(c)
		_ = spec.Validate(c)
	})
}

func TestOAuth2AndRateLimitAreValid(t *testing.T) {
	c := load(t, "order-management/connector.yaml")
	c.Connection.Secrets = append(c.Connection.Secrets, spec.Secret{Name: "clientId", Required: true}, spec.Secret{Name: "clientSecret", Required: true})
	c.Connection.Authentication = spec.Authentication{Type: spec.AuthOAuth2, TokenURL: "https://idp.example/oauth/token",
		ClientIDRef: "clientId", ClientSecretRef: "clientSecret", Scopes: []string{"orders.read"}}
	c.Connection.RateLimit = &spec.RateLimit{RequestsPerSecond: 2.5}
	c.Capabilities[0].Policy.Retry = &spec.RetryPolicy{MaxRetries: 0}
	spec.Normalize(c)
	if err := spec.Validate(c).Err(); err != nil {
		t.Fatal(err)
	}
	if c.Connection.Authentication.ClientAuthentication != spec.ClientAuthBasic || c.Connection.RateLimit.Burst != 1 {
		t.Fatalf("defaults not applied: %+v %+v", c.Connection.Authentication, c.Connection.RateLimit)
	}
}

func TestCacheTTLValidation(t *testing.T) {
	c := load(t, "order-management/connector.yaml")
	c.Capabilities[0].Policy.CacheTTL = "10m"
	if err := spec.Validate(c).Err(); err == nil || !strings.Contains(err.Error(), "cacheTTL") {
		t.Fatalf("expected a cacheTTL error, got %v", err)
	}
	c.Capabilities[0].Policy.CacheTTL = "30s"
	if err := spec.Validate(c).Err(); err != nil {
		t.Fatal(err)
	}
}

func TestDependentLookupValidation(t *testing.T) {
	c := load(t, "deployments/connector.yaml")
	cp, _ := c.Capability("listDeployments")
	opts := cp.InputSchema.Properties["service"].Options
	opts.Parameters = map[string]string{"team": "nope"}
	if err := spec.Validate(c).Err(); err == nil || !strings.Contains(err.Error(), "another parameter") {
		t.Fatalf("expected a sibling error, got %v", err)
	}
	opts.Parameters = map[string]string{"region": "team"}
	if err := spec.Validate(c).Err(); err == nil || !strings.Contains(err.Error(), "is not a parameter of") {
		t.Fatalf("expected a lookup parameter error, got %v", err)
	}
}
