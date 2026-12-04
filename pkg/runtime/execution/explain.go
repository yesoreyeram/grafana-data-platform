package execution

import (
	"context"
	"sort"
	"strings"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Plan describes what an execution would do, without sending a request.
// It never contains secret values.
type Plan struct {
	ConnectorID      string           `json:"connectorId"`
	ConnectorVersion string           `json:"connectorVersion,omitempty"`
	CapabilityID     string           `json:"capabilityId"`
	Protocol         string           `json:"protocol"`
	Method           string           `json:"method"`
	URL              string           `json:"url"`
	Headers          []PlanHeader     `json:"headers"`
	Authentication   PlanAuth         `json:"authentication"`
	Pagination       *spec.Pagination `json:"pagination,omitempty"`
	MaxRequests      int              `json:"maxRequests"`
	Timeout          string           `json:"timeout"`
	MaxRows          int              `json:"maxRows"`
	MaxResponseBytes int64            `json:"maxResponseBytes"`
	MaxRetries       int              `json:"maxRetries"`
	RateLimit        *spec.RateLimit  `json:"rateLimit,omitempty"`
	CacheTTL         string           `json:"cacheTTL,omitempty"`
	AllowedHosts     []string         `json:"allowedHosts"`
	// NetworkPolicy is "allowed", or the reason the URL would be refused
	// before connecting. Addresses are checked again at dial time.
	NetworkPolicy string   `json:"networkPolicy"`
	Extraction    string   `json:"extraction"`
	Fields        []string `json:"fields"`
	Notices       []string `json:"notices,omitempty"`
}

// PlanHeader is a request header. Credential values are replaced.
type PlanHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// PlanAuth summarizes authentication without secret values.
type PlanAuth struct {
	Type     string   `json:"type"`
	TokenURL string   `json:"tokenURL,omitempty"`
	Scopes   []string `json:"scopes,omitempty"`
	Secrets  []string `json:"secrets,omitempty"`
}

const redacted = "[credential]"

// Explain validates an invocation and returns the plan an execution would
// follow (FR-176, FR-179). Plans are deterministic: the same definition,
// connection settings, parameters and time range always produce the same
// plan. Secrets are not required.
func (e *Executor) Explain(c *spec.Connector, conn Connection, inv Invocation) (*Plan, error) {
	r := &run{e: e, c: c, conn: conn, inv: inv, res: &Result{}, phase: e.now(), explaining: true}
	if err := r.prepare(context.Background()); err != nil {
		return nil, err
	}
	adapter, ok := adapters[r.cp.Execution.Protocol]
	if !ok {
		return nil, newError(CategoryConfiguration, "unsupported protocol %q", r.cp.Execution.Protocol)
	}
	p, err := adapter.explain(r)
	if err != nil {
		return nil, err
	}
	p.Notices = append(p.Notices, r.res.Notices...)
	return p, nil
}

func (r *run) explainHTTP() (*Plan, error) {
	u, err := r.buildURL()
	if err != nil {
		return nil, err
	}
	h, err := r.buildHeaders()
	if err != nil {
		return nil, err
	}
	a := r.c.Connection.Authentication
	auth := PlanAuth{Type: a.Type}
	for _, ref := range []string{a.CredentialRef, a.UsernameRef, a.PasswordRef, a.ClientIDRef, a.ClientSecretRef} {
		if ref != "" {
			auth.Secrets = append(auth.Secrets, ref)
		}
	}
	switch a.Type {
	case spec.AuthBearer, spec.AuthBasic, spec.AuthOAuth2:
		h.Set("Authorization", redacted)
	case spec.AuthAPIKey:
		h.Set(a.Header, redacted)
	}
	if a.Type == spec.AuthOAuth2 {
		if tu, err := resolveTokenURL(a.TokenURL, r.base); err == nil {
			auth.TokenURL = tu.String()
		}
		auth.Scopes = a.Scopes
	}
	headers := make([]PlanHeader, 0, len(h))
	for name, vals := range h {
		headers = append(headers, PlanHeader{Name: name, Value: strings.Join(vals, ", ")})
	}
	sort.Slice(headers, func(i, j int) bool { return headers[i].Name < headers[j].Name })

	p := &Plan{
		ConnectorID: r.c.Metadata.ID, ConnectorVersion: r.c.Metadata.Version, CapabilityID: r.cp.ID,
		Protocol: r.cp.Execution.Protocol, Method: r.cp.Execution.Method, URL: u.String(),
		Headers: headers, Authentication: auth,
		MaxRequests: r.limits.maxRequests, Timeout: r.limits.timeout.String(), MaxRows: r.limits.maxRows,
		MaxResponseBytes: r.limits.maxResponseBytes, MaxRetries: r.limits.maxRetries,
		Extraction: r.cp.Output.Extraction.Expression, NetworkPolicy: "allowed",
	}
	if pg := r.cp.Execution.Pagination; pg != nil && pg.Type != spec.PaginationNone {
		p.Pagination = pg
		if pg.MaxPages > 0 && pg.MaxPages < p.MaxRequests {
			p.MaxRequests = pg.MaxPages
		}
	} else {
		p.MaxRequests = 1
	}
	if rate, burst := r.rateLimit(); rate > 0 {
		p.RateLimit = &spec.RateLimit{RequestsPerSecond: rate, Burst: burst}
	}
	if key, ttl := r.cacheKey(); key != "" {
		p.CacheTTL = ttl.String()
	}
	for h := range r.allowedHosts() {
		p.AllowedHosts = append(p.AllowedHosts, h)
	}
	sort.Strings(p.AllowedHosts)
	if r.policyErr != nil {
		p.NetworkPolicy = AsError(r.policyErr).Message
	} else if err := r.e.network.CheckURL(u); err != nil {
		p.NetworkPolicy = AsError(err).Message
	}
	for _, f := range r.cp.Output.Fields {
		p.Fields = append(p.Fields, f.Name+" ("+f.Type+")")
	}
	if r.usesTimeRange() && (r.inv.TimeRange.From.IsZero() || r.inv.TimeRange.To.IsZero()) {
		p.Notices = append(p.Notices, "no time range was given, so time range bindings are left out")
	}
	return p, nil
}
