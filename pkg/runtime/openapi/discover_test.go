package openapi

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

func discover(t *testing.T, name string) *Result {
	t.Helper()
	b, err := fs.ReadFile(examples.FS, name)
	if err != nil {
		t.Fatal(err)
	}
	res, err := Discover(b)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func op(res *Result, id string) *Operation {
	for i := range res.Operations {
		if res.Operations[i].ID == id {
			return &res.Operations[i]
		}
	}
	return nil
}

func TestDiscoverOrderManagement(t *testing.T) {
	res := discover(t, "order-management/openapi.yaml")
	c := res.Draft
	if c.Metadata.ID != "order-management" || c.Metadata.Name != "Order Management" {
		t.Fatalf("metadata: %+v", c.Metadata)
	}
	if c.Connection.Authentication.Type != spec.AuthBearer {
		t.Fatalf("expected bearer auth, got %+v", c.Connection.Authentication)
	}
	if d := c.Connection.Configuration.Properties["baseURL"].Default; d != "http://mockapi:8081" {
		t.Fatalf("baseURL default %v", d)
	}
	for _, id := range []string{"createOrder", "cancelOrder"} {
		if o := op(res, id); o == nil || o.Supported || !strings.Contains(strings.Join(o.Reasons, " "), "excluded") {
			t.Errorf("%s should be excluded: %+v", id, o)
		}
	}
	for _, id := range []string{"listOrders", "getOrder", "orderStatistics", "orderTimeseries", "listCustomers", "health"} {
		if o := op(res, id); o == nil || !o.Supported {
			t.Errorf("%s should be supported: %+v", id, o)
		}
	}
	list, _ := c.Capability("listOrders")
	if list.Output.Extraction.Expression != "$.orders" {
		t.Errorf("extraction: %s", list.Output.Extraction.Expression)
	}
	status := list.InputSchema.Properties["status"]
	if status == nil || len(status.Enum) != 3 {
		t.Errorf("status enum not resolved through $ref: %+v", status)
	}
	if list.InputSchema.Properties["limit"].Default != 100.0 {
		t.Errorf("limit default: %v", list.InputSchema.Properties["limit"].Default)
	}
	fields := map[string]string{}
	for _, f := range list.Output.Fields {
		fields[f.Name] = f.Type + " " + f.Source
	}
	if fields["created_at"] != "time $.created_at" || fields["customer_name"] != "string $.customer.name" || fields["amount"] != "float64 $.amount" {
		t.Errorf("fields: %v", fields)
	}
	get, _ := c.Capability("getOrder")
	if !get.InputSchema.IsRequired("orderId") || get.Execution.PathParameters["orderId"].From != "input.orderId" {
		t.Errorf("path parameter: %+v", get.Execution)
	}
	if diags := spec.Validate(c); diags.HasErrors() {
		t.Fatalf("draft should be valid: %v", diags.Err())
	}
	found := false
	for _, d := range res.Diagnostics {
		if strings.Contains(d.Message, "pagination requires manual configuration") {
			found = true
		}
	}
	if !found {
		t.Error("expected a pagination diagnostic for listCustomers")
	}
}

func TestDiscoverDeployments(t *testing.T) {
	res := discover(t, "deployments/openapi.json")
	c := res.Draft
	a := c.Connection.Authentication
	if a.Type != spec.AuthAPIKey || a.Header != "X-API-Key" {
		t.Fatalf("auth: %+v", a)
	}
	if o := op(res, "rollback"); o == nil || o.Supported {
		t.Error("POST rollback must be excluded")
	}
	inc, ok := c.Capability("listIncidents")
	if !ok {
		t.Fatal("listIncidents missing")
	}
	if inc.Output.Extraction.Expression != "$.data" {
		t.Errorf("extraction %s", inc.Output.Extraction.Expression)
	}
	if sev := inc.InputSchema.Properties["severity"]; sev == nil || sev.Type != "array" || len(sev.Items.Enum) != 3 {
		t.Errorf("severity: %+v", sev)
	}
	dep, _ := c.Capability("listDeployments")
	if dep.Output.Extraction.Expression != "$" {
		t.Errorf("top-level arrays extract from $")
	}
	oauthWarned := false
	for _, d := range res.Diagnostics {
		if strings.Contains(d.Message, "client credentials flow") {
			oauthWarned = true
		}
	}
	if !oauthWarned {
		t.Error("expected oauth2 diagnostic")
	}
	if diags := spec.Validate(c); diags.HasErrors() {
		t.Fatalf("draft should be valid: %v", diags.Err())
	}
}

func TestDiscoverSafety(t *testing.T) {
	cases := map[string]struct {
		doc  string
		want string
	}{
		"swagger": {`{"swagger":"2.0"}`, "swagger 2.0"},
		"version": {`{"openapi":"4.0"}`, "unsupported OpenAPI version"},
		"not obj": {`[1,2]`, "object"},
		"too big": {"openapi: 3.0.0\nx: " + strings.Repeat("a", MaxDocumentBytes), "exceeds"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Discover([]byte(tc.doc))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected %q, got %v", tc.want, err)
			}
		})
	}
}

func TestExternalAndCyclicRefsAreNotFollowed(t *testing.T) {
	doc := `
openapi: 3.0.0
info: {title: Refs}
paths:
  /a:
    get:
      parameters:
        - $ref: 'https://evil.example.com/param.yaml'
      responses: {'200': {description: ok}}
  /b:
    get:
      parameters:
        - {name: q, in: query, required: true, schema: {$ref: '#/components/schemas/Loop'}}
      responses: {'200': {description: ok}}
components:
  schemas:
    Loop: {$ref: '#/components/schemas/Loop'}
`
	res, err := Discover([]byte(doc))
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range res.Operations {
		if o.Supported {
			t.Errorf("%s should be unsupported: %+v", o.ID, o)
		}
	}
}

func FuzzDiscover(f *testing.F) {
	f.Add([]byte(`{"openapi":"3.0.0","paths":{"/x":{"get":{"responses":{"200":{"description":"ok"}}}}}}`))
	f.Fuzz(func(t *testing.T, data []byte) {
		_, _ = Discover(data)
	})
}

func TestDiscoverHealthCheck(t *testing.T) {
	doc := []byte(`openapi: 3.0.3
info: {title: Health, version: "1"}
servers: [{url: "https://api.example.com"}]
paths:
  /items:
    get:
      operationId: listItems
      responses: {"200": {description: ok}}
  /healthz:
    get:
      operationId: healthz
      responses: {"200": {description: ok}}
`)
	res, err := Discover(doc)
	if err != nil {
		t.Fatal(err)
	}
	if hc := res.Draft.Connection.HealthCheck; hc == nil || hc.Path != "/healthz" {
		t.Fatalf("health check = %+v, want path /healthz", hc)
	}
}

func TestDiscoverOAuth2ClientCredentials(t *testing.T) {
	doc := []byte(`openapi: 3.0.3
info: {title: OAuth, version: "1"}
servers: [{url: "https://api.example.com"}]
security: [{oauth: [items.read]}]
components:
  securitySchemes:
    oauth:
      type: oauth2
      flows:
        clientCredentials:
          tokenUrl: https://login.example.com/oauth/token
          scopes: {items.read: Read items, items.write: Write items}
paths:
  /items:
    get:
      operationId: listItems
      responses: {"200": {description: ok}}
`)
	res, err := Discover(doc)
	if err != nil {
		t.Fatal(err)
	}
	a := res.Draft.Connection.Authentication
	if a.Type != spec.AuthOAuth2 || a.TokenURL != "https://login.example.com/oauth/token" || len(a.Scopes) != 1 || a.Scopes[0] != "items.read" {
		t.Fatalf("authentication = %+v", a)
	}
	spec.Normalize(res.Draft)
	if err := spec.Validate(res.Draft).Err(); err != nil {
		t.Fatal(err)
	}
}
