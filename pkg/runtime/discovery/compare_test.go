package discovery_test

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/discovery"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/openapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

func discovered(t *testing.T) *spec.Connector {
	t.Helper()
	doc, err := fs.ReadFile(examples.FS, "order-management/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	res, err := openapi.Provider{}.Discover(doc)
	if err != nil {
		t.Fatal(err)
	}
	spec.Normalize(res.Draft)
	return res.Draft
}

func TestCompareIdenticalDocuments(t *testing.T) {
	a := discovered(t)
	cmp := discovery.Compare(a, discovered(t))
	if len(cmp.Changes) != 0 || cmp.Breaking != 0 {
		t.Fatalf("changes = %+v", cmp.Changes)
	}
}

func TestCompareDetectsChanges(t *testing.T) {
	cur := discovered(t)
	cur.Capabilities = append(cur.Capabilities, spec.Capability{ID: "handMade", Provenance: []string{spec.ProvenanceManual},
		Execution: spec.Execution{Method: "GET", Path: "/custom"}})
	next := spec.Clone(cur)
	next.Capabilities = next.Capabilities[:len(next.Capabilities)-1] // manual capability is not in documents

	list := &next.Capabilities[0]
	var victim string
	for name := range list.InputSchema.Properties {
		victim = name
		break
	}
	delete(list.InputSchema.Properties, victim)
	list.InputSchema.Properties["tenant"] = &jsonschema.Schema{Type: jsonschema.TypeString}
	list.InputSchema.Required = append(list.InputSchema.Required, "tenant")
	list.Output.Fields[0].Type = spec.FieldFloat64

	removed := next.Capabilities[1].ID
	next.Capabilities = append(next.Capabilities[:1], next.Capabilities[2:]...)

	renamed := &next.Capabilities[1]
	oldID := renamed.ID
	renamed.ID = "renamedOperation"

	next.Capabilities = append(next.Capabilities, spec.Capability{ID: "listRefunds", Execution: spec.Execution{Method: "GET", Path: "/refunds"}})

	cmp := discovery.Compare(cur, next)
	want := map[string]string{
		"parameter \"" + victim + "\" was removed": discovery.Breaking,
		"new required parameter \"tenant\"":        discovery.Breaking,
		"changed type from":                        discovery.Breaking,
		"is no longer in the document":             discovery.Breaking,
		"now identified as \"renamedOperation\"":   discovery.Info,
		"new operation GET /refunds":               discovery.Info,
	}
	for text, sev := range want {
		found := false
		for _, c := range cmp.Changes {
			if strings.Contains(c.Message, text) {
				found = true
				if c.Severity != sev {
					t.Errorf("%q: severity %s, want %s", text, c.Severity, sev)
				}
			}
		}
		if !found {
			t.Errorf("missing change %q in %+v", text, cmp.Changes)
		}
	}
	for _, c := range cmp.Changes {
		if c.Capability == "handMade" || c.Capability == oldID && strings.Contains(c.Message, "no longer") {
			t.Errorf("unexpected change %+v", c)
		}
		if c.Capability == removed && !strings.Contains(c.Message, "no longer") {
			t.Errorf("unexpected change for removed capability: %+v", c)
		}
	}
	if cmp.Breaking != 4 || len(cmp.Added) != 1 || cmp.Added[0] != "listRefunds" {
		t.Fatalf("breaking=%d added=%v", cmp.Breaking, cmp.Added)
	}
	if cmp.Changes[0].Severity != discovery.Breaking {
		t.Fatal("breaking changes should be listed first")
	}
}

func TestRegistry(t *testing.T) {
	r := discovery.NewRegistry(openapi.Provider{})
	if _, err := r.Get("openapi"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Get("graphql"); err == nil {
		t.Fatal("expected an error for an unknown provider")
	}
	if l := r.List(); len(l) != 1 || l[0].Name != "openapi" {
		t.Fatalf("list = %+v", l)
	}
}
