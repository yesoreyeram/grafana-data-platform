// Package app is the Data Studio app plugin backend. It exposes the
// authoring API (registry, discovery, validation, preview, publication and
// import/export) as Grafana plugin resources.
package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/discovery"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/observability"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/openapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/registry"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// PluginID is the app plugin identifier.
const PluginID = "yesoreyeram-datastudio-app"

// maxRequestBytes bounds request bodies (specifications are at most 5 MiB).
const maxRequestBytes = openapi.MaxDocumentBytes + 1<<20

// Dependencies are created once per plugin process.
type Dependencies struct {
	Registry *registry.Store
	Network  policy.Network
	Logger   *slog.Logger
	Metrics  *observability.Metrics
	// DiscoveryURLs are the approved URL prefixes for importing OpenAPI
	// documents. Empty disables URL import.
	DiscoveryURLs URLAllowlist
}

// App is the app plugin instance.
type App struct {
	backend.CallResourceHandler
	deps      Dependencies
	executor  *execution.Executor
	fetcher   *specFetcher
	providers *discovery.Registry
}

var _ instancemgmt.InstanceDisposer = (*App)(nil)

// NewFactory returns the app instance factory.
func NewFactory(deps Dependencies) func(context.Context, backend.AppInstanceSettings) (instancemgmt.Instance, error) {
	return func(_ context.Context, _ backend.AppInstanceSettings) (instancemgmt.Instance, error) {
		a := &App{deps: deps, executor: execution.New(execution.Options{Network: deps.Network, Logger: deps.Logger, Metrics: deps.Metrics}),
			fetcher: newSpecFetcher(deps.Network, deps.DiscoveryURLs, nil), providers: discovery.NewRegistry(openapi.Provider{})}
		a.CallResourceHandler = httpadapter.New(a.routes())
		return a, nil
	}
}

// Dispose releases resources.
func (a *App) Dispose() { a.executor.Close() }

// Roles in increasing order of privilege.
const (
	roleViewer = "Viewer"
	roleEditor = "Editor"
	roleAdmin  = "Admin"
)

func roleRank(r string) int {
	switch r {
	case roleAdmin:
		return 3
	case roleEditor:
		return 2
	case roleViewer:
		return 1
	}
	return 0
}

type caller struct {
	orgID int64
	login string
	role  string
}

type handler func(w http.ResponseWriter, r *http.Request, c caller) error

// guard resolves the trusted caller from Grafana's plugin context and
// enforces the minimum organization role. Caller identity never comes from
// request parameters.
func (a *App) guard(minRole string, h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		pc := backend.PluginConfigFromContext(r.Context())
		c := caller{orgID: orgID(pc)}
		if pc.User != nil {
			c.login, c.role = pc.User.Login, pc.User.Role
			if c.login == "" {
				// Anonymous access has a role but no login.
				c.login = "anonymous"
			}
		}
		if c.orgID == 0 || c.role == "" {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if roleRank(c.role) < roleRank(minRole) {
			writeError(w, http.StatusForbidden, fmt.Sprintf("this action requires the %s role", minRole))
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxRequestBytes)
		if err := h(w, r, c); err != nil {
			a.writeErr(w, err)
		}
	}
}

// orgID resolves the caller's organization from the request namespace:
// "default" is organization 1, "org-<n>" is organization n and a Grafana
// Cloud "stacks-<id>" namespace has a single organization. Older Grafana
// versions only set the deprecated OrgID field.
func orgID(pc backend.PluginContext) int64 {
	switch ns := pc.Namespace; {
	case ns == "default", strings.HasPrefix(ns, "stacks-"):
		return 1
	case strings.HasPrefix(ns, "org-"):
		if n, err := strconv.ParseInt(strings.TrimPrefix(ns, "org-"), 10, 64); err == nil && n > 0 {
			return n
		}
		return 0
	}
	return pc.OrgID //nolint:staticcheck // fallback for Grafana versions without namespaces
}

func (a *App) routes() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /settings", a.guard(roleViewer, a.settings))
	mux.HandleFunc("GET /examples", a.guard(roleViewer, a.listExamples))
	mux.HandleFunc("GET /examples/{id}/{kind}", a.guard(roleViewer, a.getExample))
	mux.HandleFunc("GET /activity", a.guard(roleViewer, a.activity))
	mux.HandleFunc("GET /discovery/providers", a.guard(roleViewer, a.listProviders))
	mux.HandleFunc("POST /discovery/{provider}", a.guard(roleEditor, a.discover))
	mux.HandleFunc("POST /connectors/{id}/rediscover", a.guard(roleEditor, a.rediscover))
	mux.HandleFunc("POST /validate", a.guard(roleEditor, a.validateDocument))
	mux.HandleFunc("GET /connectors", a.guard(roleViewer, a.listConnectors))
	mux.HandleFunc("POST /connectors", a.guard(roleEditor, a.createConnector))
	mux.HandleFunc("POST /connectors/import", a.guard(roleEditor, a.importConnector))
	mux.HandleFunc("GET /connectors/{id}", a.guard(roleViewer, a.getConnector))
	mux.HandleFunc("DELETE /connectors/{id}", a.guard(roleAdmin, a.deleteConnector))
	mux.HandleFunc("PUT /connectors/{id}/draft", a.guard(roleEditor, a.updateDraft))
	mux.HandleFunc("POST /connectors/{id}/validate", a.guard(roleEditor, a.validateConnector))
	mux.HandleFunc("POST /connectors/{id}/duplicate", a.guard(roleEditor, a.duplicateConnector))
	mux.HandleFunc("POST /connectors/{id}/preview", a.guard(roleEditor, a.preview))
	mux.HandleFunc("POST /connectors/{id}/explain", a.guard(roleEditor, a.explain))
	mux.HandleFunc("POST /connectors/{id}/publish", a.guard(roleAdmin, a.publish))
	mux.HandleFunc("POST /connectors/{id}/lifecycle", a.guard(roleAdmin, a.lifecycle))
	mux.HandleFunc("GET /connectors/{id}/versions", a.guard(roleViewer, a.listVersions))
	mux.HandleFunc("GET /connectors/{id}/versions/{version}", a.guard(roleViewer, a.getVersion))
	mux.HandleFunc("GET /connectors/{id}/export", a.guard(roleViewer, a.export))
	return mux
}

// ---- responses ----

type apiError struct {
	Message     string           `json:"message"`
	Diagnostics spec.Diagnostics `json:"diagnostics,omitempty"`
	Category    string           `json:"category,omitempty"`
	Details     []string         `json:"details,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, apiError{Message: msg})
}

type statusError struct {
	status int
	body   apiError
}

func (e *statusError) Error() string { return e.body.Message }

func badRequest(format string, args ...any) error {
	return &statusError{status: http.StatusBadRequest, body: apiError{Message: fmt.Sprintf(format, args...)}}
}

func (a *App) writeErr(w http.ResponseWriter, err error) {
	var se *statusError
	var mbe *http.MaxBytesError
	switch {
	case errors.As(err, &se):
		writeJSON(w, se.status, se.body)
	case errors.As(err, &mbe):
		writeError(w, http.StatusRequestEntityTooLarge, "the request body is too large")
	case errors.Is(err, registry.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, registry.ErrConflict):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, registry.ErrInvalid):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		a.deps.Logger.Error("request failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return err
		}
		return badRequest("invalid JSON request body")
	}
	return nil
}

// ---- settings and examples ----

func (a *App) settings(w http.ResponseWriter, _ *http.Request, c caller) error {
	n := a.deps.Network
	writeJSON(w, http.StatusOK, map[string]any{
		"role": c.role,
		"network": map[string]any{
			"allowHttp": n.AllowHTTP, "allowPrivateNetworks": n.AllowPrivate, "allowedPrivateHosts": n.PrivateHosts,
		},
		"limits": map[string]any{
			"defaultTimeout": spec.DefaultTimeout.String(), "maxTimeout": spec.MaxTimeout.String(),
			"defaultMaxRows": spec.DefaultMaxRows, "maxResponseBytes": spec.MaxResponseBytes,
			"maxSpecificationBytes": openapi.MaxDocumentBytes, "maxOperations": openapi.MaxOperations,
		},
		"apiVersion": spec.APIVersion,
		"discovery":  map[string]any{"allowedURLs": a.deps.DiscoveryURLs.Strings()},
	})
	return nil
}

func (a *App) listExamples(w http.ResponseWriter, _ *http.Request, _ caller) error {
	writeJSON(w, http.StatusOK, examples.List)
	return nil
}

func (a *App) getExample(w http.ResponseWriter, r *http.Request, _ caller) error {
	id, kind := r.PathValue("id"), r.PathValue("kind")
	for _, ex := range examples.List {
		if ex.ID != id {
			continue
		}
		name := ex.OpenAPI
		if kind == "connector" {
			name = ex.Connector
		} else if kind != "openapi" {
			break
		}
		b, err := fs.ReadFile(examples.FS, name)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]string{"name": name, "content": string(b)})
		return nil
	}
	return fmt.Errorf("example %q: %w", id, registry.ErrNotFound)
}

func (a *App) activity(w http.ResponseWriter, r *http.Request, c caller) error {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 20
	}
	ev, err := a.deps.Registry.Events(c.orgID, limit)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, ev)
	return nil
}

// ---- discovery and validation ----

type discoveryRequest struct {
	Provider string `json:"provider"`
	Source   struct {
		Type    string `json:"type"`
		Content string `json:"content"`
		URL     string `json:"url,omitempty"`
	} `json:"source"`
}

func (a *App) listProviders(w http.ResponseWriter, _ *http.Request, _ caller) error {
	writeJSON(w, http.StatusOK, a.providers.List())
	return nil
}

func (a *App) discover(w http.ResponseWriter, r *http.Request, c caller) error {
	var req discoveryRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	res, err := a.runDiscovery(r, c, req)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, res)
	return nil
}

// runDiscovery resolves the provider (path value, then body) and the source
// document (pasted, or downloaded from an approved URL), then discovers.
func (a *App) runDiscovery(r *http.Request, c caller, req discoveryRequest) (*discovery.Result, error) {
	name := r.PathValue("provider")
	if name == "" {
		name = req.Provider
	}
	if name == "" {
		name = "openapi"
	}
	if req.Provider != "" && req.Provider != name {
		return nil, badRequest("the provider in the body does not match the URL")
	}
	provider, err := a.providers.Get(name)
	if err != nil {
		return nil, badRequest("%v", err)
	}
	content := []byte(req.Source.Content)
	switch req.Source.Type {
	case "", "document":
	case "url":
		b, err := a.fetcher.fetch(r.Context(), req.Source.URL)
		if err != nil {
			a.deps.Logger.Warn("discovery document fetch failed", "org", c.orgID, "error", err)
			return nil, err
		}
		content = b
		a.audit(c, "discovery.fetched", "", "")
	default:
		return nil, badRequest("unsupported source type %q", req.Source.Type)
	}
	start := time.Now()
	res, err := provider.Discover(content)
	a.deps.Metrics.Discovery.Observe(time.Since(start).Seconds())
	if err != nil {
		return nil, badRequest("%v", err)
	}
	if req.Source.Type == "url" && res.Draft.Discovery != nil {
		res.Draft.Discovery.Source = req.Source.URL
	}
	a.deps.Logger.Info("discovery", "provider", name, "org", c.orgID, "operations", len(res.Operations),
		"capabilities", len(res.Draft.Capabilities), "durationMs", time.Since(start).Milliseconds())
	return res, nil
}

// rediscover compares a connector's draft with a new version of its source
// document and returns the changes plus the operations that are new.
func (a *App) rediscover(w http.ResponseWriter, r *http.Request, c caller) error {
	var req discoveryRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	rec, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
	if err != nil {
		return err
	}
	if req.Provider == "" && rec.Draft.Discovery != nil {
		req.Provider = rec.Draft.Discovery.Provider
	}
	res, err := a.runDiscovery(r, c, req)
	if err != nil {
		return err
	}
	spec.Normalize(res.Draft)
	current := spec.Clone(rec.Draft)
	spec.Normalize(current)
	cmp := discovery.Compare(current, res.Draft)
	added := []spec.Capability{}
	for _, id := range cmp.Added {
		if cp, ok := res.Draft.Capability(id); ok {
			added = append(added, *cp)
		}
	}
	a.audit(c, "connector.rediscovered", rec.ID, "")
	writeJSON(w, http.StatusOK, map[string]any{
		"comparison":      cmp,
		"newCapabilities": added,
		"discovery":       res.Draft.Discovery,
		"diagnostics":     res.Diagnostics,
	})
	return nil
}

type documentRequest struct {
	// Content is a JSON or YAML connector document.
	Content    string          `json:"content,omitempty"`
	Definition *spec.Connector `json:"definition,omitempty"`
}

func (d documentRequest) connector() (*spec.Connector, error) {
	if d.Definition != nil {
		// Re-encode through Parse so unknown fields are rejected consistently.
		b, err := json.Marshal(d.Definition)
		if err != nil {
			return nil, badRequest("invalid definition")
		}
		c, err := spec.Parse(b)
		if err != nil {
			return nil, badRequest("%v", err)
		}
		return c, nil
	}
	if strings.TrimSpace(d.Content) == "" {
		return nil, badRequest("a connector definition is required")
	}
	c, err := spec.Parse([]byte(d.Content))
	if err != nil {
		return nil, badRequest("%v", err)
	}
	return c, nil
}

type validationResponse struct {
	Valid       bool             `json:"valid"`
	Diagnostics spec.Diagnostics `json:"diagnostics"`
	Checksum    string           `json:"checksum,omitempty"`
	Definition  *spec.Connector  `json:"definition"`
}

func validationOf(c *spec.Connector) validationResponse {
	c = spec.Clone(c)
	spec.Normalize(c)
	d := spec.Validate(c)
	if d == nil {
		d = spec.Diagnostics{}
	}
	resp := validationResponse{Valid: !d.HasErrors(), Diagnostics: d, Definition: c}
	if resp.Valid {
		resp.Checksum, _ = spec.Checksum(c)
	}
	return resp
}

func (a *App) validateDocument(w http.ResponseWriter, r *http.Request, _ caller) error {
	var req documentRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	c, err := req.connector()
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, validationOf(c))
	return nil
}

// ---- connectors ----

type connectorSummary struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Description   string   `json:"description,omitempty"`
	Tags          []string `json:"tags,omitempty"`
	Status        string   `json:"status"`
	LatestVersion string   `json:"latestVersion,omitempty"`
	Versions      []string `json:"versions"`
	Capabilities  int      `json:"capabilities"`
	// CapabilityIndex lists the enabled capabilities for search (FR-010).
	CapabilityIndex []capabilityRef  `json:"capabilityIndex"`
	Auth            string           `json:"auth"`
	DraftRevision   int64            `json:"draftRevision"`
	Valid           bool             `json:"valid"`
	Diagnostics     spec.Diagnostics `json:"diagnostics,omitempty"`
	UpdatedAt       time.Time        `json:"updatedAt"`
	UpdatedBy       string           `json:"updatedBy,omitempty"`
	CreatedAt       time.Time        `json:"createdAt"`
}

type capabilityRef struct {
	ID   string   `json:"id"`
	Name string   `json:"name"`
	Tags []string `json:"tags,omitempty"`
}

func summarize(r *registry.Record, withDiags bool) connectorSummary {
	s := connectorSummary{
		ID: r.ID, Name: r.Name, Description: r.Description, Tags: r.Tags, Status: r.Status,
		DraftRevision: r.DraftRevision, UpdatedAt: r.UpdatedAt, UpdatedBy: r.UpdatedBy, CreatedAt: r.CreatedAt,
		Versions: []string{}, Auth: r.Draft.Connection.Authentication.Type, CapabilityIndex: []capabilityRef{},
	}
	for _, v := range r.Versions {
		s.Versions = append(s.Versions, v.Version)
	}
	if v := r.LatestVersion(); v != nil {
		s.LatestVersion = v.Version
	}
	for _, cp := range r.Draft.Capabilities {
		if cp.Enabled() {
			s.Capabilities++
			s.CapabilityIndex = append(s.CapabilityIndex, capabilityRef{ID: cp.ID, Name: cp.Name, Tags: cp.Tags})
		}
	}
	d := spec.Validate(r.Draft)
	s.Valid = !d.HasErrors()
	if withDiags {
		s.Diagnostics = d
	}
	return s
}

func (a *App) listConnectors(w http.ResponseWriter, r *http.Request, c caller) error {
	recs, err := a.deps.Registry.List(c.orgID)
	if err != nil {
		return err
	}
	publishedOnly := r.URL.Query().Get("published") == "true"
	out := []connectorSummary{}
	for _, rec := range recs {
		if publishedOnly && len(rec.Versions) == 0 {
			continue
		}
		if publishedOnly && rec.Status == registry.StatusArchived {
			continue
		}
		out = append(out, summarize(rec, false))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type connectorDetail struct {
	connectorSummary
	Draft    *spec.Connector `json:"draft"`
	Versions []versionInfo   `json:"versionHistory"`
	Next     string          `json:"suggestedVersion"`
}

type versionInfo struct {
	Version     string    `json:"version"`
	Checksum    string    `json:"checksum"`
	PublishedAt time.Time `json:"publishedAt"`
	PublishedBy string    `json:"publishedBy,omitempty"`
	Deprecated  bool      `json:"deprecated,omitempty"`
}

func detail(rec *registry.Record) connectorDetail {
	d := connectorDetail{connectorSummary: summarize(rec, true), Draft: rec.Draft, Versions: []versionInfo{}, Next: registry.NextVersion(rec)}
	for i := len(rec.Versions) - 1; i >= 0; i-- {
		v := rec.Versions[i]
		d.Versions = append(d.Versions, versionInfo{v.Version, v.Checksum, v.PublishedAt, v.PublishedBy, v.Deprecated})
	}
	return d
}

func (a *App) getConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	rec, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, detail(rec))
	return nil
}

func (a *App) createConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	var req documentRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	def, err := req.connector()
	if err != nil {
		return err
	}
	def.Metadata.Version = ""
	rec, err := a.deps.Registry.Create(c.orgID, def, c.login, "connector.created")
	if err != nil {
		return err
	}
	a.audit(c, "connector.created", rec.ID, "")
	writeJSON(w, http.StatusCreated, detail(rec))
	return nil
}

func (a *App) importConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	var req documentRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	def, err := req.connector()
	if err != nil {
		return err
	}
	// Imported documents keep their content but always start as drafts.
	def.Metadata.Version = ""
	rec, err := a.deps.Registry.Create(c.orgID, def, c.login, "definition.imported")
	if err != nil {
		return err
	}
	a.audit(c, "definition.imported", rec.ID, "")
	writeJSON(w, http.StatusCreated, detail(rec))
	return nil
}

func (a *App) duplicateConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	var req struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err := decode(r, &req); err != nil {
		return err
	}
	src, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
	if err != nil {
		return err
	}
	def := spec.Clone(src.Draft)
	def.Metadata.ID, def.Metadata.Name, def.Metadata.Version = req.ID, req.Name, ""
	if def.Metadata.Name == "" {
		def.Metadata.Name = src.Name + " (copy)"
	}
	rec, err := a.deps.Registry.Create(c.orgID, def, c.login, "connector.duplicated")
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, detail(rec))
	return nil
}

func (a *App) updateDraft(w http.ResponseWriter, r *http.Request, c caller) error {
	var req struct {
		documentRequest
		Revision int64 `json:"revision"`
	}
	if err := decode(r, &req); err != nil {
		return err
	}
	if ifMatch := r.Header.Get("If-Match"); ifMatch != "" {
		req.Revision, _ = strconv.ParseInt(strings.Trim(ifMatch, `"`), 10, 64)
	}
	def, err := req.connector()
	if err != nil {
		return err
	}
	rec, err := a.deps.Registry.UpdateDraft(c.orgID, r.PathValue("id"), def, req.Revision, c.login)
	if err != nil {
		return err
	}
	a.audit(c, "draft.updated", rec.ID, "")
	writeJSON(w, http.StatusOK, detail(rec))
	return nil
}

func (a *App) validateConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	rec, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, validationOf(rec.Draft))
	return nil
}

func (a *App) deleteConnector(w http.ResponseWriter, r *http.Request, c caller) error {
	id := r.PathValue("id")
	if err := a.deps.Registry.Delete(c.orgID, id, c.login); err != nil {
		return err
	}
	a.audit(c, "connector.deleted", id, "")
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) publish(w http.ResponseWriter, r *http.Request, c caller) error {
	var req struct {
		Version string `json:"version"`
	}
	if err := decode(r, &req); err != nil {
		return err
	}
	id := r.PathValue("id")
	cur, err := a.deps.Registry.Get(c.orgID, id)
	if err != nil {
		return err
	}
	if req.Version == "" {
		req.Version = registry.NextVersion(cur)
	}
	probe := spec.Clone(cur.Draft)
	probe.Metadata.Version = req.Version
	spec.Normalize(probe)
	if diags := spec.Validate(probe); diags.HasErrors() {
		return &statusError{status: http.StatusBadRequest, body: apiError{Message: "the connector definition is not valid and cannot be published", Diagnostics: diags}}
	}
	rec, v, err := a.deps.Registry.Publish(c.orgID, id, req.Version, c.login)
	if err != nil {
		return err
	}
	a.audit(c, "connector.published", id, v.Version)
	writeJSON(w, http.StatusOK, map[string]any{"connector": detail(rec), "version": v})
	return nil
}

func (a *App) lifecycle(w http.ResponseWriter, r *http.Request, c caller) error {
	var req struct {
		Action string `json:"action"`
	}
	if err := decode(r, &req); err != nil {
		return err
	}
	if !slices.Contains([]string{"deprecate", "archive", "restore"}, req.Action) {
		return badRequest("action must be deprecate, archive or restore")
	}
	rec, err := a.deps.Registry.SetLifecycle(c.orgID, r.PathValue("id"), req.Action, c.login)
	if err != nil {
		return err
	}
	a.audit(c, "connector."+req.Action, rec.ID, "")
	writeJSON(w, http.StatusOK, detail(rec))
	return nil
}

func (a *App) listVersions(w http.ResponseWriter, r *http.Request, c caller) error {
	rec, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, detail(rec).Versions)
	return nil
}

func (a *App) getVersion(w http.ResponseWriter, r *http.Request, c caller) error {
	v, err := a.deps.Registry.GetVersion(c.orgID, r.PathValue("id"), r.PathValue("version"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, v)
	return nil
}

func (a *App) export(w http.ResponseWriter, r *http.Request, c caller) error {
	id := r.PathValue("id")
	var def *spec.Connector
	if version := r.URL.Query().Get("version"); version != "" {
		v, err := a.deps.Registry.GetVersion(c.orgID, id, version)
		if err != nil {
			return err
		}
		def = v.Definition
	} else {
		rec, err := a.deps.Registry.Get(c.orgID, id)
		if err != nil {
			return err
		}
		def = rec.Draft
	}
	var body []byte
	var err error
	format := r.URL.Query().Get("format")
	switch format {
	case "", "json":
		format = "json"
		body, err = spec.MarshalJSON(def)
	case "yaml":
		body, err = spec.MarshalYAML(def)
	default:
		return badRequest("format must be json or yaml")
	}
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]string{"format": format, "filename": def.Metadata.ID + "." + format, "content": string(body)})
	return nil
}

// ---- preview ----

type previewRequest struct {
	// Definition optionally overrides the stored draft (unsaved edits).
	Definition   *spec.Connector   `json:"definition,omitempty"`
	CapabilityID string            `json:"capabilityId"`
	Parameters   map[string]any    `json:"parameters,omitempty"`
	Config       map[string]any    `json:"config,omitempty"`
	Secrets      map[string]string `json:"secrets,omitempty"`
	TimeRange    *struct {
		From time.Time `json:"from"`
		To   time.Time `json:"to"`
	} `json:"timeRange,omitempty"`
}

type previewColumn struct {
	Name   string `json:"name"`
	Type   string `json:"type"`
	Unit   string `json:"unit,omitempty"`
	Values []any  `json:"values"`
}

type previewResponse struct {
	OK      bool             `json:"ok"`
	Error   *execution.Error `json:"error,omitempty"`
	Columns []previewColumn  `json:"columns"`
	Notices []string         `json:"notices,omitempty"`
	Stats   execution.Stats  `json:"stats"`
	Diags   spec.Diagnostics `json:"diagnostics,omitempty"`
	Format  string           `json:"format,omitempty"`
}

const previewRows = 500

// preview executes a capability with transient credentials. It uses exactly
// the same runtime, network policy and limits as data source queries; the
// credentials are used for this request only and are never stored or logged.
// previewDefinition returns the definition a preview or explain request
// targets: the unsaved working copy if sent, otherwise the stored draft.
func (a *App) previewDefinition(r *http.Request, c caller, req previewRequest) (*spec.Connector, error) {
	var def *spec.Connector
	if req.Definition != nil {
		b, _ := json.Marshal(req.Definition)
		parsed, err := spec.Parse(b)
		if err != nil {
			return nil, badRequest("%v", err)
		}
		def = parsed
	} else {
		rec, err := a.deps.Registry.Get(c.orgID, r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		def = rec.Draft
	}
	if def.Metadata.ID != r.PathValue("id") {
		return nil, badRequest("the definition does not belong to this connector")
	}
	spec.Normalize(def)
	return def, nil
}

func (req previewRequest) invocation() execution.Invocation {
	inv := execution.Invocation{CapabilityID: req.CapabilityID, Parameters: req.Parameters}
	if req.TimeRange != nil {
		inv.TimeRange = execution.TimeRange{From: req.TimeRange.From, To: req.TimeRange.To}
	}
	return inv
}

// explain returns the request plan for a capability without calling the API.
func (a *App) explain(w http.ResponseWriter, r *http.Request, c caller) error {
	var req previewRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	def, err := a.previewDefinition(r, c, req)
	if err != nil {
		return err
	}
	if diags := spec.Validate(def); diags.HasErrors() {
		return &statusError{status: http.StatusBadRequest, body: apiError{Message: "the connector definition is not valid", Diagnostics: diags}}
	}
	conn := execution.Connection{ID: fmt.Sprintf("preview:%d", c.orgID), Config: req.Config,
		Limits: execution.Limits{MaxRows: previewRows}, DisableCache: true}
	plan, err := a.executor.Explain(def, conn, req.invocation())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"error": execution.AsError(err)})
		return nil
	}
	writeJSON(w, http.StatusOK, map[string]any{"plan": plan})
	return nil
}

func (a *App) preview(w http.ResponseWriter, r *http.Request, c caller) error {
	var req previewRequest
	if err := decode(r, &req); err != nil {
		return err
	}
	def, err := a.previewDefinition(r, c, req)
	if err != nil {
		return err
	}
	if diags := spec.Validate(def); diags.HasErrors() {
		writeJSON(w, http.StatusOK, previewResponse{Error: &execution.Error{Category: execution.CategoryConfiguration, Message: "the connector definition is not valid"}, Diags: diags, Columns: []previewColumn{}})
		return nil
	}
	inv := req.invocation()
	if req.TimeRange == nil {
		now := time.Now()
		inv.TimeRange = execution.TimeRange{From: now.Add(-6 * time.Hour), To: now}
	}
	// Previews share one rate limit per organization and connector.
	conn := execution.Connection{ID: fmt.Sprintf("preview:%d", c.orgID), Config: req.Config, Secrets: req.Secrets,
		Limits: execution.Limits{MaxRows: previewRows}, DisableCache: true}
	res, err := a.executor.Execute(r.Context(), def, conn, inv)
	a.audit(c, "preview.executed", def.Metadata.ID, "")
	resp := previewResponse{OK: err == nil, Columns: []previewColumn{}, Stats: res.Stats, Notices: res.Notices, Format: res.Format}
	if err != nil {
		resp.Error = execution.AsError(err)
		if resp.Error.Category == execution.CategoryNetworkPolicy {
			a.audit(c, "policy.violation", def.Metadata.ID, "")
		}
	}
	for _, col := range res.Columns {
		vals := col.Values
		if vals == nil {
			vals = []any{}
		}
		resp.Columns = append(resp.Columns, previewColumn{Name: col.Name, Type: col.Type, Unit: col.Unit, Values: vals})
	}
	writeJSON(w, http.StatusOK, resp)
	return nil
}

// audit writes a structured audit log line containing metadata only.
func (a *App) audit(c caller, action, connector, version string) {
	a.deps.Logger.Info("audit", "action", action, "org", c.orgID, "actor", c.login, "connector", connector, "version", version)
}
