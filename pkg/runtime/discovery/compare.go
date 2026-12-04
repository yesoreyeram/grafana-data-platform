package discovery

import (
	"fmt"
	"slices"
	"sort"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Change severities.
const (
	// Breaking changes can make saved queries or dashboards fail.
	Breaking = "breaking"
	// Warning changes may alter results but keep queries valid.
	Warning = "warning"
	// Info changes are additions.
	Info = "info"
)

// Change is one difference between a connector and a rediscovered draft.
type Change struct {
	Severity   string `json:"severity"`
	Capability string `json:"capability,omitempty"`
	Path       string `json:"path,omitempty"`
	Message    string `json:"message"`
}

// Comparison is the outcome of comparing a connector with a rediscovered
// draft (FR-051, FR-052, FR-053).
type Comparison struct {
	Changes []Change `json:"changes"`
	// Breaking counts breaking changes.
	Breaking int `json:"breaking"`
	// Added lists capabilities that exist only in the rediscovered draft.
	Added []string `json:"added"`
}

// Compare reports how next differs from current. Capabilities are matched
// by ID, then by method and path, so an operation renamed in the document
// is reported as moved rather than removed and added. Capabilities created
// by hand (provenance "manual") are not expected in the document.
func Compare(current, next *spec.Connector) Comparison {
	cmp := Comparison{Changes: []Change{}, Added: []string{}}
	add := func(sev, capID, path, format string, args ...any) {
		cmp.Changes = append(cmp.Changes, Change{Severity: sev, Capability: capID, Path: path, Message: fmt.Sprintf(format, args...)})
		if sev == Breaking {
			cmp.Breaking++
		}
	}

	if a, b := current.Connection.Authentication.Type, next.Connection.Authentication.Type; a != b {
		add(Warning, "", "connection.authentication.type", "the document now declares %s authentication instead of %s", b, a)
	}

	endpoint := func(c *spec.Capability) string { return c.Execution.Method + " " + c.Execution.Path }
	matched := map[string]bool{}
	for i := range current.Capabilities {
		cur := &current.Capabilities[i]
		nxt, ok := next.Capability(cur.ID)
		if !ok {
			for j := range next.Capabilities {
				cand := &next.Capabilities[j]
				if !matched[cand.ID] && endpoint(cand) == endpoint(cur) {
					nxt, ok = cand, true
					add(Info, cur.ID, "", "the operation is now identified as %q", cand.ID)
					break
				}
			}
		}
		if !ok {
			if slices.Contains(cur.Provenance, spec.ProvenanceManual) {
				continue
			}
			sev := Breaking
			if cur.Disabled {
				sev = Warning
			}
			add(sev, cur.ID, "", "%s is no longer in the document", endpoint(cur))
			continue
		}
		matched[nxt.ID] = true
		if endpoint(cur) != endpoint(nxt) {
			add(Warning, cur.ID, "execution", "the endpoint changed from %s to %s", endpoint(cur), endpoint(nxt))
		}
		compareInputs(cur, nxt, add)
		compareFields(cur, nxt, add)
	}
	for _, nc := range next.Capabilities {
		if !matched[nc.ID] {
			if _, exists := current.Capability(nc.ID); !exists {
				cmp.Added = append(cmp.Added, nc.ID)
				add(Info, nc.ID, "", "new operation %s", endpoint(&nc))
			}
		}
	}
	sort.SliceStable(cmp.Changes, func(i, j int) bool {
		return rank(cmp.Changes[i].Severity) < rank(cmp.Changes[j].Severity)
	})
	return cmp
}

func rank(sev string) int {
	switch sev {
	case Breaking:
		return 0
	case Warning:
		return 1
	}
	return 2
}

type addFunc func(sev, capID, path, format string, args ...any)

func compareInputs(cur, nxt *spec.Capability, add addFunc) {
	cs, ns := props(cur.InputSchema), props(nxt.InputSchema)
	for _, name := range sortedKeys(cs) {
		p := "inputSchema." + name
		n, ok := ns[name]
		if !ok {
			add(Breaking, cur.ID, p, "parameter %q was removed; saved queries that set it will fail validation", name)
			continue
		}
		c := cs[name]
		if c.Type != n.Type {
			add(Breaking, cur.ID, p, "parameter %q changed type from %s to %s", name, c.Type, n.Type)
		}
		if removed := missing(enumOf(c), enumOf(n)); len(removed) > 0 {
			add(Warning, cur.ID, p, "parameter %q no longer accepts %v", name, removed)
		}
	}
	for _, name := range sortedKeys(ns) {
		if _, ok := cs[name]; ok {
			continue
		}
		if slices.Contains(nxt.InputSchema.Required, name) && ns[name].Default == nil {
			add(Breaking, cur.ID, "inputSchema."+name, "new required parameter %q; existing queries do not set it", name)
		} else {
			add(Info, cur.ID, "inputSchema."+name, "new optional parameter %q", name)
		}
	}
	for _, name := range nxt.InputSchema.Required {
		if _, existed := cs[name]; existed && !slices.Contains(cur.InputSchema.Required, name) {
			add(Breaking, cur.ID, "inputSchema."+name, "parameter %q is now required", name)
		}
	}
}

func compareFields(cur, nxt *spec.Capability, add addFunc) {
	nf := map[string]spec.Field{}
	for _, f := range nxt.Output.Fields {
		nf[f.Name] = f
	}
	for _, f := range cur.Output.Fields {
		n, ok := nf[f.Name]
		if !ok {
			add(Warning, cur.ID, "output.fields."+f.Name, "field %q is no longer documented in the response", f.Name)
			continue
		}
		if n.Type != f.Type {
			add(Breaking, cur.ID, "output.fields."+f.Name, "field %q changed type from %s to %s", f.Name, f.Type, n.Type)
		}
	}
	if cur.Output.Extraction.Expression != nxt.Output.Extraction.Expression {
		add(Warning, cur.ID, "output.extraction", "records are now at %s instead of %s", nxt.Output.Extraction.Expression, cur.Output.Extraction.Expression)
	}
}

func props(s *jsonschema.Schema) map[string]*jsonschema.Schema {
	if s == nil || s.Properties == nil {
		return map[string]*jsonschema.Schema{}
	}
	return s.Properties
}

func enumOf(s *jsonschema.Schema) []any {
	if s.Type == jsonschema.TypeArray && s.Items != nil {
		return s.Items.Enum
	}
	return s.Enum
}

// missing returns the values of a that are not in b. An empty b means the
// parameter is no longer restricted, so nothing is missing.
func missing(a, b []any) []any {
	if len(b) == 0 {
		return nil
	}
	var out []any
	for _, v := range a {
		found := false
		for _, w := range b {
			found = found || fmt.Sprint(v) == fmt.Sprint(w)
		}
		if !found {
			out = append(out, v)
		}
	}
	return out
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
