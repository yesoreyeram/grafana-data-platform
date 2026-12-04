// Package discovery defines the provider interface that turns a source
// description (an OpenAPI document today) into a connector draft, and
// compares rediscovered drafts with existing connectors.
package discovery

import (
	"fmt"
	"sort"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Operation summarizes a discovered operation.
type Operation struct {
	ID          string   `json:"id"`
	Method      string   `json:"method"`
	Path        string   `json:"path"`
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Tags        []string `json:"tags,omitempty"`
	Supported   bool     `json:"supported"`
	Reasons     []string `json:"reasons,omitempty"`
	Parameters  []Param  `json:"parameters,omitempty"`
	Fields      int      `json:"fields"`
	Provenance  string   `json:"provenance"`
}

// Param summarizes a discovered parameter.
type Param struct {
	Name     string `json:"name"`
	In       string `json:"in"`
	Type     string `json:"type"`
	Required bool   `json:"required"`
	Enum     []any  `json:"enum,omitempty"`
}

// AuthScheme summarizes a declared security scheme.
type AuthScheme struct {
	Name      string `json:"name"`
	Type      string `json:"type"`
	Supported bool   `json:"supported"`
	Detail    string `json:"detail,omitempty"`
}

// Result is the outcome of discovery.
type Result struct {
	Draft       *spec.Connector  `json:"connectorDraft"`
	Operations  []Operation      `json:"operations"`
	Servers     []string         `json:"servers,omitempty"`
	AuthSchemes []AuthScheme     `json:"authSchemes,omitempty"`
	Diagnostics spec.Diagnostics `json:"diagnostics"`
}

// Provider discovers capabilities from one kind of source document.
// Providers never execute operations or fetch remote references.
type Provider interface {
	// Name is the stable identifier used in API requests and provenance.
	Name() string
	// Title is shown to users.
	Title() string
	// Discover parses a document and returns an editable draft.
	Discover(content []byte) (*Result, error)
}

// Registry holds the available providers.
type Registry struct {
	providers map[string]Provider
}

// NewRegistry returns a registry with the given providers.
func NewRegistry(providers ...Provider) *Registry {
	r := &Registry{providers: map[string]Provider{}}
	for _, p := range providers {
		r.providers[p.Name()] = p
	}
	return r
}

// Get returns the named provider.
func (r *Registry) Get(name string) (Provider, error) {
	p, ok := r.providers[name]
	if !ok {
		return nil, fmt.Errorf("unsupported discovery provider %q", name)
	}
	return p, nil
}

// ProviderInfo describes a provider for clients.
type ProviderInfo struct {
	Name  string `json:"name"`
	Title string `json:"title"`
}

// List returns the providers sorted by name.
func (r *Registry) List() []ProviderInfo {
	out := make([]ProviderInfo, 0, len(r.providers))
	for _, p := range r.providers {
		out = append(out, ProviderInfo{Name: p.Name(), Title: p.Title()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}
