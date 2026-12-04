package execution

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonpath"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// TimeRange is the dashboard time range of an invocation.
type TimeRange struct {
	From time.Time
	To   time.Time
}

// Limits are connection-level overrides. Zero values keep the capability
// policy; non-zero values may only tighten it.
type Limits struct {
	Timeout time.Duration
	MaxRows int
	// RequestsPerSecond adds or tightens the connector's rate limit.
	RequestsPerSecond float64
}

// Connection is a configured instance of a connector.
type Connection struct {
	// ID identifies the connection (for example a data source UID). It
	// scopes client-side rate limits.
	ID string
	// Config holds non-secret settings, including baseURL.
	Config map[string]any
	// Secrets holds decrypted credentials keyed by secret name. They are
	// only ever placed in request headers by the authentication provider.
	Secrets map[string]string
	Limits  Limits
	// DisableCache turns off result caching (previews test unsaved drafts).
	DisableCache bool
}

// Invocation is a request to run one capability.
type Invocation struct {
	CapabilityID string
	Parameters   map[string]any
	TimeRange    TimeRange
}

// Column is a typed output column.
type Column struct {
	Name   string `json:"name"`
	Type   string `json:"type"`
	Unit   string `json:"unit,omitempty"`
	Values []any  `json:"-"`
}

// Phase is a timed execution step for the execution inspector.
type Phase struct {
	Name     string        `json:"name"`
	Duration time.Duration `json:"durationNs"`
}

// Stats summarizes an execution.
type Stats struct {
	ExecutionID   string        `json:"executionId"`
	Requests      int           `json:"requests"`
	ResponseBytes int64         `json:"responseBytes"`
	Rows          int           `json:"rows"`
	Duration      time.Duration `json:"durationNs"`
	LastStatus    int           `json:"lastStatus,omitempty"`
	Retries       int           `json:"retries,omitempty"`
	Cached        bool          `json:"cached,omitempty"`
	Throttled     time.Duration `json:"throttledNs,omitempty"`
	Phases        []Phase       `json:"phases"`
}

// Result is the normalized output of an execution.
type Result struct {
	ConnectorID      string   `json:"connectorId"`
	ConnectorVersion string   `json:"connectorVersion,omitempty"`
	CapabilityID     string   `json:"capabilityId"`
	Format           string   `json:"format"`
	Columns          []Column `json:"columns"`
	Notices          []string `json:"notices,omitempty"`
	Truncated        bool     `json:"truncated,omitempty"`
	Stats            Stats    `json:"stats"`
}

// Rows returns the number of output rows.
func (r *Result) Rows() int {
	if len(r.Columns) == 0 {
		return 0
	}
	return len(r.Columns[0].Values)
}

// Executor runs capabilities. It is safe for concurrent use. One executor
// (and therefore one HTTP transport) is created per connection so that
// connection pools are never shared across connections.
type Executor struct {
	network policy.Network
	client  *http.Client
	logger  *slog.Logger
	metrics Recorder
	tracer  trace.Tracer
	now     func() time.Time

	tokens    tokenCache
	limiters  limiters
	cache     resultCache
	retryBase time.Duration
}

// Options configures an Executor.
type Options struct {
	Network policy.Network
	Logger  *slog.Logger
	Metrics Recorder
	// Transport overrides the HTTP transport (tests only). When nil a
	// policy-enforcing transport is created.
	Transport http.RoundTripper
	// RetryBaseDelay overrides the first retry backoff (tests only).
	RetryBaseDelay time.Duration
}

// New creates an executor.
func New(opts Options) *Executor {
	if opts.Network.MaxRedirects == 0 {
		opts.Network.MaxRedirects = 3
	}
	if opts.Logger == nil {
		opts.Logger = slog.New(slog.DiscardHandler)
	}
	if opts.Metrics == nil {
		opts.Metrics = NopRecorder{}
	}
	transport := opts.Transport
	if transport == nil {
		transport = &http.Transport{
			Proxy:                 nil, // user-controlled proxies are prohibited
			DialContext:           opts.Network.DialContext,
			ForceAttemptHTTP2:     true,
			MaxIdleConns:          32,
			MaxIdleConnsPerHost:   8,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: spec.MaxTimeout,
		}
	}
	e := &Executor{
		network: opts.Network,
		logger:  opts.Logger,
		metrics: opts.Metrics,
		tracer:  otel.Tracer("github.com/yesoreyeram/grafana-data-platform/runtime"),
		now:     time.Now,

		retryBase: opts.RetryBaseDelay,
	}
	if e.retryBase <= 0 {
		e.retryBase = defaultRetryBase
	}
	e.client = &http.Client{Transport: transport, CheckRedirect: e.checkRedirect}
	return e
}

// Close releases idle connections.
func (e *Executor) Close() {
	e.client.CloseIdleConnections()
}

type ctxKey struct{}

type requestScope struct {
	allowedHosts map[string]bool
}

func (e *Executor) checkRedirect(req *http.Request, via []*http.Request) error {
	if len(via) > e.network.MaxRedirects {
		return fmt.Errorf("%w: more than %d redirects", policy.ErrDenied, e.network.MaxRedirects)
	}
	if err := e.network.CheckURL(req.URL); err != nil {
		return err
	}
	scope, _ := req.Context().Value(ctxKey{}).(*requestScope)
	if scope == nil || !scope.allowedHosts[hostKey(req.URL)] {
		return fmt.Errorf("%w: redirect to %s is outside the connection's allowed hosts", policy.ErrDenied, req.URL.Host)
	}
	// Credentials are only forwarded within the original origin.
	if hostKey(req.URL) != hostKey(via[0].URL) || req.URL.Scheme != via[0].URL.Scheme {
		req.Header.Del("Authorization")
		for k := range req.Header {
			if k != "Accept" && k != "User-Agent" {
				req.Header.Del(k)
			}
		}
	}
	return nil
}

func hostKey(u *url.URL) string {
	return strings.ToLower(u.Hostname()) + ":" + policy.Port(u)
}

// effectiveLimits combines the capability policy with connection overrides
// and runtime maximums.
type effectiveLimits struct {
	timeout          time.Duration
	maxRows          int
	maxResponseBytes int64
	maxRequests      int
	maxRetries       int
}

func limitsFor(cp *spec.Capability, conn Limits) effectiveLimits {
	l := effectiveLimits{
		timeout:          spec.DefaultTimeout,
		maxRows:          spec.DefaultMaxRows,
		maxResponseBytes: spec.DefaultMaxResponseBytes,
		maxRequests:      spec.DefaultMaxRequests,
		maxRetries:       spec.DefaultMaxRetries,
	}
	if p := cp.Policy; p != nil {
		if d, err := time.ParseDuration(p.Timeout); err == nil && d > 0 {
			l.timeout = min(d, spec.MaxTimeout)
		}
		if p.MaxRows > 0 {
			l.maxRows = min(p.MaxRows, spec.MaxRows)
		}
		if p.MaxResponseBytes > 0 {
			l.maxResponseBytes = min(p.MaxResponseBytes, spec.MaxResponseBytes)
		}
		if p.MaxRequests > 0 {
			l.maxRequests = min(p.MaxRequests, spec.MaxRequests)
		}
		if p.Retry != nil {
			l.maxRetries = max(0, min(p.Retry.MaxRetries, spec.MaxRetries))
		}
	}
	if conn.Timeout > 0 && conn.Timeout < l.timeout {
		l.timeout = conn.Timeout
	}
	if conn.MaxRows > 0 && conn.MaxRows < l.maxRows {
		l.maxRows = conn.MaxRows
	}
	return l
}

type run struct {
	e      *Executor
	c      *spec.Connector
	cp     *spec.Capability
	conn   Connection
	inv    Invocation
	params map[string]any
	config map[string]any
	base   *url.URL
	limits effectiveLimits
	auth   Authenticator
	res    *Result
	phase  time.Time
	// explaining skips checks that need secrets (Executor.Explain).
	explaining bool
	policyErr  error
}

func (r *run) mark(name string) {
	now := r.e.now()
	r.res.Stats.Phases = append(r.res.Stats.Phases, Phase{Name: name, Duration: now.Sub(r.phase)})
	r.phase = now
}

// Execute runs a capability against a connection. The connector must have
// been normalized and validated; Execute re-validates the parts it uses and
// fails closed on anything unexpected.
func (e *Executor) Execute(ctx context.Context, c *spec.Connector, conn Connection, inv Invocation) (res *Result, err error) {
	start := e.now()
	res = &Result{ConnectorID: c.Metadata.ID, ConnectorVersion: c.Metadata.Version, CapabilityID: inv.CapabilityID, Stats: Stats{ExecutionID: newExecutionID()}}
	ctx, span := e.tracer.Start(ctx, "studio.execute", trace.WithAttributes(
		attribute.String("studio.connector", c.Metadata.ID),
		attribute.String("studio.connector_version", c.Metadata.Version),
		attribute.String("studio.capability", inv.CapabilityID),
		attribute.String("studio.execution_id", res.Stats.ExecutionID),
	))
	e.metrics.ExecutionStarted()
	defer func() {
		res.Stats.Duration = e.now().Sub(start)
		res.Stats.Rows = res.Rows()
		outcome := "success"
		if err != nil {
			xe := AsError(err)
			err = xe
			outcome = string(xe.Category)
			span.SetStatus(codes.Error, xe.Message)
			span.SetAttributes(attribute.String("studio.error_category", string(xe.Category)))
			e.logger.Warn("capability execution failed", "executionId", res.Stats.ExecutionID, "connector", c.Metadata.ID,
				"connectorVersion", c.Metadata.Version, "capability", inv.CapabilityID, "category", xe.Category,
				"status", xe.Status, "error", xe.Message, "durationMs", res.Stats.Duration.Milliseconds())
		} else {
			e.logger.Info("capability executed", "executionId", res.Stats.ExecutionID, "connector", c.Metadata.ID,
				"connectorVersion", c.Metadata.Version, "capability", inv.CapabilityID, "requests", res.Stats.Requests,
				"rows", res.Stats.Rows, "responseBytes", res.Stats.ResponseBytes, "durationMs", res.Stats.Duration.Milliseconds())
		}
		e.metrics.ExecutionFinished(outcome, res.Stats.Duration, res.Stats.Rows, res.Stats.ResponseBytes)
		span.End()
	}()

	r := &run{e: e, c: c, conn: conn, inv: inv, res: res, phase: start}
	if err := r.prepare(ctx); err != nil {
		return res, err
	}
	key, ttl := r.cacheKey()
	if ttl > 0 {
		if hit, age, ok := e.cache.get(key, e.now()); ok {
			hit.Stats = res.Stats
			hit.Stats.Cached = true
			hit.Notices = append(hit.Notices, fmt.Sprintf("served from the cache (%s old)", age.Round(time.Second)))
			*res = *hit
			r.mark("cache")
			return res, nil
		}
	}
	adapter, ok := adapters[r.cp.Execution.Protocol]
	if !ok {
		return res, newError(CategoryConfiguration, "unsupported protocol %q", r.cp.Execution.Protocol)
	}
	if err := adapter.execute(r, ctx); err != nil {
		return res, err
	}
	if ttl > 0 {
		e.cache.put(key, res, e.now(), ttl)
	}
	return res, nil
}

func (r *run) prepare(ctx context.Context) error {
	_, span := r.e.tracer.Start(ctx, "studio.validate_input")
	defer span.End()
	cp, ok := r.c.Capability(r.inv.CapabilityID)
	if !ok {
		return newError(CategoryValidation, "unknown capability %q", r.inv.CapabilityID)
	}
	if !cp.Enabled() {
		return newError(CategoryValidation, "capability %q is disabled", cp.ID)
	}
	if cp.Execution.Method != http.MethodGet || (cp.Policy != nil && !cp.Policy.ReadOnly) {
		return newError(CategoryAuthorization, "capability %q is not a read-only operation", cp.ID)
	}
	if cp.Deprecated != nil {
		msg := fmt.Sprintf("capability %q is deprecated", cp.ID)
		if cp.Deprecated.Message != "" {
			msg += ": " + cp.Deprecated.Message
		}
		r.res.Notices = append(r.res.Notices, msg)
	}
	r.cp = cp
	r.res.Format = cp.Output.Format
	r.limits = limitsFor(cp, r.conn.Limits)

	params, issues := jsonschema.NormalizeObject(cp.InputSchema, r.inv.Parameters)
	if len(issues) > 0 {
		e := newError(CategoryValidation, "invalid parameters for %q", cp.ID)
		for _, is := range issues {
			e.Details = append(e.Details, is.String())
		}
		e.Message += ": " + strings.Join(e.Details, "; ")
		r.e.metrics.PolicyDenied("validation")
		return e
	}
	r.params = params
	r.mark("validate_input")

	if err := r.resolveConnection(); err != nil {
		return err
	}
	r.mark("resolve_configuration")
	return nil
}

// resolveConnection validates the connection configuration, the base URL
// against the network policy and the presence of required secrets.
func (r *run) resolveConnection() error {

	config, issues := jsonschema.NormalizeObject(r.c.Connection.Configuration, r.conn.Config)
	if len(issues) > 0 {
		e := newError(CategoryConfiguration, "invalid connection configuration")
		for _, is := range issues {
			e.Details = append(e.Details, is.String())
		}
		e.Message += ": " + strings.Join(e.Details, "; ")
		return e
	}
	r.config = config
	base, err := url.Parse(fmt.Sprint(config["baseURL"]))
	if err != nil || base.Host == "" {
		return newError(CategoryConfiguration, "baseURL must be an absolute URL")
	}
	if base.RawQuery != "" || base.Fragment != "" {
		return newError(CategoryConfiguration, "baseURL must not contain a query string or fragment")
	}
	if err := r.e.network.CheckURL(base); err != nil {
		if !r.explaining {
			r.e.metrics.PolicyDenied("network")
			return err
		}
		// Explain reports the denial in the plan instead of failing.
		r.policyErr = err
	}
	r.base = base
	for _, s := range r.c.Connection.Secrets {
		if s.Required && r.conn.Secrets[s.Name] == "" && !r.explaining {
			return newError(CategoryAuthentication, "the connection is missing the required secret %q", s.Name)
		}
	}
	return nil
}

// CheckConnection validates a connection without executing any request.
func (e *Executor) CheckConnection(c *spec.Connector, conn Connection) error {
	r := &run{e: e, c: c, conn: conn, res: &Result{}, phase: e.now()}
	return r.resolveConnection()
}

func (r *run) allowedHosts() map[string]bool {
	hosts := map[string]bool{hostKey(r.base): true}
	for _, h := range r.c.Connection.AllowedHosts {
		u := &url.URL{Scheme: r.base.Scheme, Host: h}
		hosts[hostKey(u)] = true
	}
	return hosts
}

// executeHTTP is the HTTP protocol adapter: it sends bounded, paginated GET
// requests and maps the JSON responses into columns.
func (r *run) executeHTTP(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, r.limits.timeout)
	defer cancel()
	ctx = context.WithValue(ctx, ctxKey{}, &requestScope{allowedHosts: r.allowedHosts()})

	u, err := r.buildURL()
	if err != nil {
		return err
	}
	headers, err := r.buildHeaders()
	if err != nil {
		return err
	}
	r.auth, err = newAuthenticator(authContext{e: r.e, r: r, auth: r.c.Connection.Authentication, secrets: r.conn.Secrets, base: r.base})
	if err != nil {
		return err
	}
	r.mark("build_request")

	extract, err := jsonpath.Compile(r.cp.Output.Extraction.Expression)
	if err != nil {
		return newError(CategoryConfiguration, "invalid extraction expression: %v", err)
	}
	mapper, err := newMapper(r.cp.Output.Fields)
	if err != nil {
		return newError(CategoryConfiguration, "%v", err)
	}
	r.res.Columns = mapper.columns()

	pg := r.cp.Execution.Pagination
	if pg == nil || pg.Type == spec.PaginationNone {
		pg = &spec.Pagination{Type: spec.PaginationNone}
	}
	maxPages := r.limits.maxRequests
	if pg.MaxPages > 0 && pg.MaxPages < maxPages {
		maxPages = pg.MaxPages
	}
	var totalBytes int64
	seenCursors := map[string]bool{}
	page := pg.Start
	if pg.Type == spec.PaginationPage && page == 0 {
		page = 1
	}
	offset := 0
	for i := 0; ; i++ {
		q := u.Query()
		switch pg.Type {
		case spec.PaginationPage:
			q.Set(pg.Param, strconv.Itoa(page))
			if pg.SizeParam != "" {
				q.Set(pg.SizeParam, strconv.Itoa(pg.Size))
			}
		case spec.PaginationOffset:
			q.Set(pg.Param, strconv.Itoa(offset))
			if pg.SizeParam != "" {
				q.Set(pg.SizeParam, strconv.Itoa(pg.Size))
			}
		}
		pageURL := *u
		pageURL.RawQuery = q.Encode()

		body, err := r.do(ctx, &pageURL, headers)
		if err != nil {
			return err
		}
		totalBytes += int64(len(body))
		if totalBytes > spec.MaxResponseBytes {
			r.e.metrics.LimitExceeded("total_response_bytes")
			return newError(CategoryResourceLimit, "total response size exceeded %d bytes", spec.MaxResponseBytes)
		}

		parseStart := r.e.now()
		dec := json.NewDecoder(bytes.NewReader(body))
		dec.UseNumber()
		var doc any
		if err := dec.Decode(&doc); err != nil {
			return newError(CategoryParsing, "the response is not valid JSON")
		}
		r.res.Stats.Phases = append(r.res.Stats.Phases, Phase{Name: "parse_response", Duration: r.e.now().Sub(parseStart)})
		r.phase = r.e.now()

		records := extractRecords(extract, doc)
		remaining := r.limits.maxRows - r.res.Rows()
		truncated := false
		if len(records) > remaining {
			records = records[:remaining]
			truncated = true
		}
		if err := mapper.appendRecords(r.res.Columns, records); err != nil {
			return err
		}
		r.mark("map_fields")
		if truncated {
			r.truncate(fmt.Sprintf("results were truncated to %d rows", r.limits.maxRows))
			r.e.metrics.LimitExceeded("rows")
			return nil
		}

		// Decide whether to fetch another page.
		more := false
		switch pg.Type {
		case spec.PaginationPage:
			more = len(records) >= pg.Size
			page++
		case spec.PaginationOffset:
			more = len(records) >= pg.Size
			offset += len(records)
		case spec.PaginationCursor:
			cp, _ := jsonpath.Compile(pg.CursorPath)
			next, ok := cp.First(doc)
			cursor := ""
			if ok && next != nil {
				cursor = fmt.Sprint(next)
			}
			if cursor != "" {
				if seenCursors[cursor] {
					r.res.Notices = append(r.res.Notices, "pagination stopped: the API returned a repeated cursor")
					return nil
				}
				seenCursors[cursor] = true
				q := u.Query()
				q.Set(pg.Param, cursor)
				u.RawQuery = q.Encode()
				more = true
			}
		}
		if !more {
			return nil
		}
		if i+1 >= maxPages {
			r.truncate(fmt.Sprintf("pagination stopped after %d requests; results may be incomplete", maxPages))
			r.e.metrics.LimitExceeded("requests")
			return nil
		}
	}
}

func (r *run) truncate(msg string) {
	r.res.Truncated = true
	r.res.Notices = append(r.res.Notices, msg)
}

// do performs one logical request: it applies the rate limit and
// credentials to each attempt, retries transient failures within the
// deadline, and refreshes cached credentials once after a 401.
func (r *run) do(ctx context.Context, u *url.URL, headers http.Header) ([]byte, error) {
	reauthenticated := false
	for attempt := 0; ; {
		if err := r.waitForRate(ctx); err != nil {
			return nil, err
		}
		h := headers.Clone()
		if err := r.auth.Apply(ctx, h); err != nil {
			return nil, err
		}
		body, err := r.attempt(ctx, u, h)
		if err == nil {
			return body, nil
		}
		xe := AsError(err)
		if xe.Status == http.StatusUnauthorized && !reauthenticated && r.auth.Invalidate() {
			reauthenticated = true
			continue
		}
		if attempt >= r.limits.maxRetries || !retryable(xe) || ctx.Err() != nil {
			return nil, xe
		}
		delay, ok := r.e.retryDelay(attempt, xe.retryAfter)
		if !ok || !fitsDeadline(ctx, delay, r.e.now()) {
			return nil, xe
		}
		attempt++
		r.res.Stats.Retries++
		r.e.logger.Debug("retrying request", "executionId", r.res.Stats.ExecutionID, "attempt", attempt,
			"category", xe.Category, "status", xe.Status, "delayMs", delay.Milliseconds())
		if err := sleep(ctx, delay); err != nil {
			return nil, classifyTransport(err)
		}
	}
}

func (r *run) attempt(ctx context.Context, u *url.URL, headers http.Header) ([]byte, error) {
	ctx, span := r.e.tracer.Start(ctx, "studio.http_request", trace.WithAttributes(attribute.String("http.host", u.Host)))
	defer span.End()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, newError(CategoryConfiguration, "could not build the request")
	}
	req.Header = headers
	start := r.e.now()
	r.res.Stats.Requests++
	resp, err := r.e.client.Do(req)
	if err != nil {
		r.e.metrics.UpstreamRequest("error", r.e.now().Sub(start))
		if errors.Is(err, policy.ErrDenied) {
			r.e.metrics.PolicyDenied("network")
		}
		return nil, classifyTransport(err)
	}
	defer resp.Body.Close()
	r.res.Stats.LastStatus = resp.StatusCode
	span.SetAttributes(attribute.Int("http.status_code", resp.StatusCode))

	limit := r.limits.maxResponseBytes
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	r.e.metrics.UpstreamRequest(strconv.Itoa(resp.StatusCode/100)+"xx", r.e.now().Sub(start))
	r.mark("http_request")
	if err != nil {
		return nil, classifyTransport(err)
	}
	r.res.Stats.ResponseBytes += int64(len(body))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return nil, classifyStatus(resp.StatusCode, resp.Header.Get("Retry-After"))
	}
	if int64(len(body)) > limit {
		r.e.metrics.LimitExceeded("response_bytes")
		return nil, newError(CategoryResourceLimit, "the response exceeded the %d byte limit", limit)
	}
	return body, nil
}

// resolve evaluates a binding using the restricted expression language.
// Secrets are never reachable from expressions.
func (r *run) resolve(b spec.Binding) (any, bool, error) {
	if b.Value != nil {
		return b.Value, true, nil
	}
	scope, name, _ := strings.Cut(b.From, ".")
	switch scope {
	case "input":
		v, ok := r.params[name]
		return v, ok && v != nil, nil
	case "connection":
		v, ok := r.config[name]
		return v, ok && v != nil, nil
	case "context":
		tr := r.inv.TimeRange
		if tr.From.IsZero() || tr.To.IsZero() {
			return nil, false, nil
		}
		switch strings.TrimPrefix(name, "timeRange.") {
		case "from":
			return tr.From.UTC().Format(time.RFC3339), true, nil
		case "to":
			return tr.To.UTC().Format(time.RFC3339), true, nil
		case "fromMs":
			return tr.From.UnixMilli(), true, nil
		case "toMs":
			return tr.To.UnixMilli(), true, nil
		case "fromUnix":
			return tr.From.Unix(), true, nil
		case "toUnix":
			return tr.To.Unix(), true, nil
		}
	}
	return nil, false, newError(CategoryConfiguration, "unsupported expression %q", b.From)
}

func scalarString(v any) (string, error) {
	switch t := v.(type) {
	case string:
		return t, nil
	case bool:
		return strconv.FormatBool(t), nil
	case int64:
		return strconv.FormatInt(t, 10), nil
	case int:
		return strconv.Itoa(t), nil
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64), nil
	case json.Number:
		return t.String(), nil
	}
	return "", fmt.Errorf("unsupported value type %T", v)
}

func (r *run) buildURL() (*url.URL, error) {
	ex := r.cp.Execution
	var pathErr error
	path := pathParamRe.ReplaceAllStringFunc(ex.Path, func(m string) string {
		name := m[1 : len(m)-1]
		v, ok, err := r.resolve(ex.PathParameters[name])
		if err != nil {
			pathErr = err
			return ""
		}
		if !ok {
			pathErr = newError(CategoryValidation, "path parameter %q has no value", name)
			return ""
		}
		s, err := scalarString(v)
		if err != nil {
			pathErr = newError(CategoryValidation, "path parameter %q must be a scalar", name)
			return ""
		}
		if s == "" || s == "." || s == ".." {
			pathErr = newError(CategoryValidation, "path parameter %q has an invalid value", name)
			return ""
		}
		return url.PathEscape(s)
	})
	if pathErr != nil {
		return nil, pathErr
	}
	u := *r.base
	escaped := strings.TrimSuffix(r.base.EscapedPath(), "/") + path
	unescaped, err := url.PathUnescape(escaped)
	if err != nil {
		return nil, newError(CategoryConfiguration, "invalid request path")
	}
	u.Path, u.RawPath = unescaped, escaped
	q := url.Values{}
	for name, b := range ex.QueryParameters {
		v, ok, err := r.resolve(b)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		if list, isList := v.([]any); isList {
			for _, item := range list {
				s, err := scalarString(item)
				if err != nil {
					return nil, newError(CategoryValidation, "query parameter %q contains an unsupported value", name)
				}
				q.Add(name, s)
			}
			continue
		}
		s, err := scalarString(v)
		if err != nil {
			return nil, newError(CategoryValidation, "query parameter %q must be a scalar", name)
		}
		q.Set(name, s)
	}
	u.RawQuery = q.Encode()
	return &u, nil
}

func (r *run) buildHeaders() (http.Header, error) {
	h := http.Header{}
	h.Set("Accept", "application/json")
	h.Set("User-Agent", "grafana-data-studio")
	for name, b := range r.cp.Execution.Headers {
		if spec.IsForbiddenHeader(name) {
			return nil, newError(CategoryAuthorization, "header %q is not permitted", name)
		}
		v, ok, err := r.resolve(b)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		s, err := scalarString(v)
		if err != nil || strings.ContainsAny(s, "\r\n\x00") {
			return nil, newError(CategoryValidation, "header %q has an invalid value", name)
		}
		h.Set(name, s)
	}
	return h, nil
}
