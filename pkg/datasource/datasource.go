package datasource

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"sync"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/data"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// PluginID is the data source plugin identifier.
const PluginID = "yesoreyeram-datastudio-datasource"

// maxParallelQueries bounds concurrent query targets per request.
const maxParallelQueries = 4

// Dependencies are shared by every instance.
type Dependencies struct {
	Network policy.Network
	Logger  *slog.Logger
	Metrics execution.Recorder
}

// Datasource is one configured connection.
type Datasource struct {
	cfg      instanceConfig
	executor *execution.Executor
	logger   *slog.Logger
}

var (
	_ backend.QueryDataHandler      = (*Datasource)(nil)
	_ backend.CheckHealthHandler    = (*Datasource)(nil)
	_ backend.CallResourceHandler   = (*Datasource)(nil)
	_ instancemgmt.InstanceDisposer = (*Datasource)(nil)
)

// NewFactory returns the instance factory used by datasource.Manage.
func NewFactory(deps Dependencies) func(context.Context, backend.DataSourceInstanceSettings) (instancemgmt.Instance, error) {
	return func(_ context.Context, s backend.DataSourceInstanceSettings) (instancemgmt.Instance, error) {
		cfg := loadSettings(s)
		logger := deps.Logger.With("datasourceUid", s.UID)
		if cfg.err != nil {
			logger.Warn("data source configuration is invalid", "error", cfg.err)
		}
		return &Datasource{
			cfg:      cfg,
			logger:   logger,
			executor: execution.New(execution.Options{Network: deps.Network, Logger: logger, Metrics: deps.Metrics}),
		}, nil
	}
}

// Dispose releases pooled connections when settings change.
func (d *Datasource) Dispose() { d.executor.Close() }

// QueryData executes independent query targets with bounded parallelism.
func (d *Datasource) QueryData(ctx context.Context, req *backend.QueryDataRequest) (*backend.QueryDataResponse, error) {
	resp := backend.NewQueryDataResponse()
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, maxParallelQueries)
	for _, q := range req.Queries {
		wg.Add(1)
		sem <- struct{}{}
		go func(q backend.DataQuery) {
			defer wg.Done()
			defer func() { <-sem }()
			r := d.query(ctx, q)
			mu.Lock()
			resp.Responses[q.RefID] = r
			mu.Unlock()
		}(q)
	}
	wg.Wait()
	return resp, nil
}

func (d *Datasource) query(ctx context.Context, q backend.DataQuery) backend.DataResponse {
	if d.cfg.err != nil {
		return backend.ErrDataResponseWithSource(backend.StatusBadRequest, backend.ErrorSourcePlugin, d.cfg.err.Error())
	}
	var qm Query
	if err := json.Unmarshal(q.JSON, &qm); err != nil {
		return backend.ErrDataResponseWithSource(backend.StatusBadRequest, backend.ErrorSourcePlugin, "the query is not valid JSON")
	}
	if qm.Operation == "" {
		return backend.ErrDataResponseWithSource(backend.StatusBadRequest, backend.ErrorSourcePlugin, "select an operation")
	}
	res, err := d.executor.Execute(ctx, d.cfg.connector, d.cfg.conn, execution.Invocation{
		CapabilityID: qm.Operation,
		Parameters:   qm.Parameters,
		TimeRange:    execution.TimeRange{From: q.TimeRange.From, To: q.TimeRange.To},
	})
	if err != nil {
		return errorResponse(err)
	}
	frame, err := ToFrame(q.RefID, res)
	if err != nil {
		return backend.ErrDataResponseWithSource(backend.StatusInternal, backend.ErrorSourcePlugin, err.Error())
	}
	return backend.DataResponse{Frames: data.Frames{frame}}
}

func errorResponse(err error) backend.DataResponse {
	xe := execution.AsError(err)
	status, source := backend.StatusBadRequest, backend.ErrorSourcePlugin
	switch xe.Category {
	case execution.CategoryAuthentication:
		status, source = backend.StatusUnauthorized, backend.ErrorSourceDownstream
	case execution.CategoryAuthorization:
		status, source = backend.StatusForbidden, backend.ErrorSourceDownstream
	case execution.CategoryTimeout:
		status, source = backend.StatusTimeout, backend.ErrorSourceDownstream
	case execution.CategoryRateLimit:
		status, source = backend.StatusTooManyRequests, backend.ErrorSourceDownstream
	case execution.CategoryUpstream, execution.CategoryTransport, execution.CategoryParsing, execution.CategoryContract:
		status, source = backend.StatusBadGateway, backend.ErrorSourceDownstream
	case execution.CategoryInternal:
		status = backend.StatusInternal
	}
	return backend.ErrDataResponseWithSource(status, source, xe.Error())
}

// CheckHealth validates the definition, configuration and credentials, then
// runs the connector's declared health check.
func (d *Datasource) CheckHealth(ctx context.Context, _ *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	if d.cfg.err != nil {
		return &backend.CheckHealthResult{Status: backend.HealthStatusError, Message: d.cfg.err.Error()}, nil
	}
	c := d.cfg.connector
	enabled := 0
	for _, cp := range c.Capabilities {
		if cp.Enabled() {
			enabled++
		}
	}
	label := fmt.Sprintf("%s v%s (%d capabilities)", c.Metadata.Name, c.Metadata.Version, enabled)
	hc := c.Connection.HealthCheck
	if hc == nil {
		// Without a declared check, validate configuration and secrets only.
		if err := d.executor.CheckConnection(c, d.cfg.conn); err != nil {
			return healthError(execution.AsError(err)), nil
		}
		return &backend.CheckHealthResult{Status: backend.HealthStatusOk,
			Message: label + ": configuration is valid. The connector declares no health check, so connectivity was not tested."}, nil
	}
	conn, capID := c, hc.Capability
	if hc.Path != "" {
		conn, capID = healthProbe(c, hc.Path), "__studio_health__"
	}
	// Health checks must reach the API, so they never use cached results.
	live := d.cfg.conn
	live.DisableCache = true
	res, err := d.executor.Execute(ctx, conn, live, execution.Invocation{CapabilityID: capID})
	if err != nil {
		return healthError(execution.AsError(err)), nil
	}
	msg := fmt.Sprintf("Connected to %s. Health check returned HTTP %d in %dms.", label, res.Stats.LastStatus, res.Stats.Duration.Milliseconds())
	if hc.Path != "" {
		msg += " Credentials are verified only if " + hc.Path + " requires them."
	}
	return &backend.CheckHealthResult{Status: backend.HealthStatusOk, Message: msg}, nil
}

// healthProbe adds an internal capability for a health check path. It goes
// through the same runtime, policy and credential handling as queries.
func healthProbe(c *spec.Connector, path string) *spec.Connector {
	probe := spec.Clone(c)
	if path == "" {
		return probe
	}
	probe.Capabilities = append(probe.Capabilities, spec.Capability{
		ID: "__studio_health__", Name: "Health", Type: spec.CapabilityQuery,
		Execution: spec.Execution{Protocol: "http", Method: http.MethodGet, Path: path},
		Output:    spec.Output{Format: spec.FormatTable, Extraction: spec.Extraction{Type: "jsonpath", Expression: "$"}, Fields: []spec.Field{{Name: "status", Source: "$", Type: spec.FieldString}}},
		Policy:    &spec.Policy{ReadOnly: true, Timeout: "10s", MaxRows: 1},
	})
	spec.Normalize(probe)
	return probe
}

func healthError(xe *execution.Error) *backend.CheckHealthResult {
	msg := xe.Message
	switch xe.Category {
	case execution.CategoryAuthentication:
		msg = "Authentication failed: " + msg
	case execution.CategoryNetworkPolicy:
		msg = "Blocked by network policy: " + msg + ". Ask a Grafana administrator to allow this destination."
	case execution.CategoryTransport, execution.CategoryTimeout:
		msg = "Could not reach the API: " + msg
	}
	if xe.Status != 0 {
		msg += fmt.Sprintf(" (HTTP %d)", xe.Status)
	}
	return &backend.CheckHealthResult{Status: backend.HealthStatusError, Message: msg,
		JSONDetails: mustJSON(map[string]any{"category": xe.Category, "details": xe.Details})}
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// OptionsRequest asks for the values of a dynamic dropdown.
type OptionsRequest struct {
	Capability string         `json:"capability"`
	ValueField string         `json:"valueField"`
	LabelField string         `json:"labelField,omitempty"`
	Parameters map[string]any `json:"parameters,omitempty"`
}

// Option is a dropdown entry.
type Option struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// CallResource serves resource lookups for the generated query editor.
func (d *Datasource) CallResource(ctx context.Context, req *backend.CallResourceRequest, sender backend.CallResourceResponseSender) error {
	send := func(status int, v any) error {
		return sender.Send(&backend.CallResourceResponse{Status: status, Headers: map[string][]string{"Content-Type": {"application/json"}}, Body: mustJSON(v)})
	}
	if d.cfg.err != nil {
		return send(http.StatusBadRequest, map[string]string{"message": d.cfg.err.Error()})
	}
	switch strings.Trim(req.Path, "/") {
	case "options":
		if req.Method != http.MethodPost {
			return send(http.StatusMethodNotAllowed, map[string]string{"message": "use POST"})
		}
		var or OptionsRequest
		if err := json.Unmarshal(req.Body, &or); err != nil {
			return send(http.StatusBadRequest, map[string]string{"message": "invalid request"})
		}
		opts, err := d.options(ctx, or)
		if err != nil {
			xe := execution.AsError(err)
			return send(http.StatusBadRequest, map[string]any{"message": xe.Message, "category": xe.Category})
		}
		return send(http.StatusOK, opts)
	}
	return send(http.StatusNotFound, map[string]string{"message": "not found"})
}

// options runs a lookup capability. Only capabilities referenced by an
// x-options declaration may be used, and they go through the same runtime
// and policies as ordinary queries.
func (d *Datasource) options(ctx context.Context, or OptionsRequest) ([]Option, error) {
	allowed, ok := d.lookupParameters(or)
	if !ok {
		return nil, &execution.Error{Category: execution.CategoryAuthorization, Message: "the capability is not declared as an options source"}
	}
	// Only parameters that some x-options declaration maps are passed on.
	params := map[string]any{}
	for k, v := range or.Parameters {
		if allowed[k] && v != nil && v != "" {
			params[k] = v
		}
	}
	res, err := d.executor.Execute(ctx, d.cfg.connector, d.cfg.conn, execution.Invocation{CapabilityID: or.Capability, Parameters: params})
	if err != nil {
		return nil, err
	}
	col := func(name string) []any {
		for _, c := range res.Columns {
			if c.Name == name {
				return c.Values
			}
		}
		return nil
	}
	values, labels := col(or.ValueField), col(or.LabelField)
	if values == nil {
		return nil, &execution.Error{Category: execution.CategoryContract, Message: fmt.Sprintf("the lookup has no field %q", or.ValueField)}
	}
	seen := map[string]bool{}
	out := []Option{}
	for i, v := range values {
		if v == nil {
			continue
		}
		s := fmt.Sprint(v)
		if seen[s] || len(out) >= 1000 {
			continue
		}
		seen[s] = true
		label := s
		if labels != nil && labels[i] != nil {
			label = fmt.Sprint(labels[i])
		}
		out = append(out, Option{Value: s, Label: label})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Label < out[j].Label })
	return out, nil
}

// lookupParameters reports whether the request matches an x-options
// declaration and returns the lookup parameters those declarations map.
func (d *Datasource) lookupParameters(or OptionsRequest) (map[string]bool, bool) {
	allowed := map[string]bool{}
	found := false
	for _, cp := range d.cfg.connector.Capabilities {
		for _, p := range cp.InputSchema.Properties {
			if o := p.Options; o != nil && o.Capability == or.Capability && o.ValueField == or.ValueField && (or.LabelField == "" || or.LabelField == o.LabelField) {
				found = true
				for k := range o.Parameters {
					allowed[k] = true
				}
			}
		}
	}
	return allowed, found
}
