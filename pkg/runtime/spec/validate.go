package spec

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonpath"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
)

// Hard limits applied to every definition regardless of declared policy.
const (
	DefaultTimeout          = 10 * time.Second
	MaxTimeout              = 60 * time.Second
	DefaultMaxRows          = 10000
	MaxRows                 = 100000
	DefaultMaxResponseBytes = 5 << 20
	MaxResponseBytes        = 20 << 20
	DefaultMaxRequests      = 10
	MaxRequests             = 50
	DefaultMaxRetries       = 2
	MaxRetries              = 3
	MaxRequestsPerSecond    = 1000
	MaxBurst                = 100
	MaxScopes               = 32
	MaxCacheTTL             = 5 * time.Minute
	MaxCapabilities         = 500
	MaxFields               = 500
)

// Severity of a diagnostic.
const (
	SeverityError   = "error"
	SeverityWarning = "warning"
	SeverityInfo    = "info"
)

// Diagnostic describes a validation or discovery finding.
type Diagnostic struct {
	Severity string `json:"severity"`
	Path     string `json:"path,omitempty"`
	Message  string `json:"message"`
}

// Diagnostics is a list of findings.
type Diagnostics []Diagnostic

// HasErrors reports whether any diagnostic is an error.
func (d Diagnostics) HasErrors() bool {
	for _, x := range d {
		if x.Severity == SeverityError {
			return true
		}
	}
	return false
}

// Err returns an error summarizing error diagnostics, or nil.
func (d Diagnostics) Err() error {
	var msgs []string
	for _, x := range d {
		if x.Severity == SeverityError {
			if x.Path != "" {
				msgs = append(msgs, x.Path+": "+x.Message)
			} else {
				msgs = append(msgs, x.Message)
			}
		}
	}
	if len(msgs) == 0 {
		return nil
	}
	if len(msgs) > 5 {
		msgs = append(msgs[:5], fmt.Sprintf("and %d more", len(msgs)-5))
	}
	return fmt.Errorf("invalid connector definition: %s", strings.Join(msgs, "; "))
}

var (
	connectorIDPattern  = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$`)
	capabilityIDPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_.-]{0,127}$`)
	identPattern        = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)
	semverPattern       = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$`)
	headerNamePattern   = regexp.MustCompile(`^[A-Za-z0-9!#$%&'*+.^_|~-]{1,64}$`)
	pathParamPattern    = regexp.MustCompile(`\{([^{}]*)\}`)
	placeholderPattern  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.-]{0,63}$`)
)

// Headers a definition may never set: they are controlled by the runtime,
// the authentication provider or the transport.
var forbiddenHeaders = []string{
	"authorization", "proxy-authorization", "cookie", "host", "content-length",
	"transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive",
	"forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip",
	"x-grafana-id", "x-grafana-org-id",
}

// IsForbiddenHeader reports whether a header name is reserved.
func IsForbiddenHeader(name string) bool {
	n := strings.ToLower(name)
	return slices.Contains(forbiddenHeaders, n) || strings.HasPrefix(n, "proxy-") || strings.HasPrefix(n, "sec-")
}

// ProtocolHTTP is the HTTP protocol, the only one implemented today.
const ProtocolHTTP = "http"

// Protocols lists the protocols that definitions may use. Each one needs an
// adapter in package execution (a test enforces this).
var Protocols = []string{ProtocolHTTP}

// TimeRangeExpressions are the supported context references.
var TimeRangeExpressions = []string{"from", "to", "fromMs", "toMs", "fromUnix", "toUnix"}

// Normalize fills documented defaults in place so that stored definitions
// are explicit and deterministic.
func Normalize(c *Connector) {
	if c.APIVersion == "" {
		c.APIVersion = APIVersion
	}
	if c.Kind == "" {
		c.Kind = Kind
	}
	if c.Connection.Protocol == "" {
		c.Connection.Protocol = "http"
	}
	if c.Connection.Authentication.Type == "" {
		c.Connection.Authentication.Type = AuthNone
	}
	if c.Connection.Authentication.Type == AuthAPIKey && c.Connection.Authentication.Header == "" {
		c.Connection.Authentication.Header = "X-API-Key"
	}
	if c.Connection.Authentication.Type == AuthOAuth2 && c.Connection.Authentication.ClientAuthentication == "" {
		c.Connection.Authentication.ClientAuthentication = ClientAuthBasic
	}
	if rl := c.Connection.RateLimit; rl != nil && rl.Burst == 0 {
		rl.Burst = 1
	}
	cfg := c.Connection.Configuration
	if cfg == nil {
		cfg = &jsonschema.Schema{Type: jsonschema.TypeObject}
		c.Connection.Configuration = cfg
	}
	if cfg.Type == "" {
		cfg.Type = jsonschema.TypeObject
	}
	if cfg.Properties == nil {
		cfg.Properties = map[string]*jsonschema.Schema{}
	}
	if _, ok := cfg.Properties["baseURL"]; !ok {
		cfg.Properties["baseURL"] = &jsonschema.Schema{Type: jsonschema.TypeString, Format: "uri", Title: "Base URL", Description: "Root URL of the API, for example https://api.example.com"}
	}
	if !cfg.IsRequired("baseURL") {
		cfg.Required = append([]string{"baseURL"}, cfg.Required...)
	}
	for i := range c.Capabilities {
		cp := &c.Capabilities[i]
		if cp.Type == "" {
			cp.Type = CapabilityQuery
		}
		if cp.Name == "" {
			cp.Name = cp.ID
		}
		if cp.InputSchema == nil {
			cp.InputSchema = &jsonschema.Schema{Type: jsonschema.TypeObject}
		}
		if cp.InputSchema.Type == "" {
			cp.InputSchema.Type = jsonschema.TypeObject
		}
		if cp.Execution.Protocol == "" {
			cp.Execution.Protocol = "http"
		}
		cp.Execution.Method = strings.ToUpper(cp.Execution.Method)
		if cp.Execution.Method == "" {
			cp.Execution.Method = http.MethodGet
		}
		if cp.Output.Format == "" {
			cp.Output.Format = FormatTable
		}
		if cp.Output.Extraction.Expression == "" {
			cp.Output.Extraction.Expression = "$"
		}
		if cp.Output.Extraction.Type == "" {
			cp.Output.Extraction.Type = "jsonpath"
		}
		for j := range cp.Output.Fields {
			f := &cp.Output.Fields[j]
			f.Type = normalizeFieldType(f.Type)
			if f.Source == "" {
				f.Source = "$." + f.Name
			}
		}
		if cp.Policy == nil {
			cp.Policy = &Policy{ReadOnly: true}
		}
		if p := cp.Execution.Pagination; p != nil && p.Type == "" {
			p.Type = PaginationNone
		}
	}
}

func normalizeFieldType(t string) string {
	switch strings.ToLower(t) {
	case "", "string", "text":
		return FieldString
	case "bool", "boolean":
		return FieldBoolean
	case "int", "integer", "int64", "long":
		return FieldInt64
	case "number", "float", "float64", "double":
		return FieldFloat64
	case "time", "date-time", "datetime", "timestamp":
		return FieldTime
	}
	return t
}

// Validate checks a normalized definition and returns all findings.
func Validate(c *Connector) Diagnostics {
	v := &validator{}
	v.connector(c)
	return v.diags
}

type validator struct {
	diags Diagnostics
}

func (v *validator) errorf(path, format string, args ...any) {
	v.diags = append(v.diags, Diagnostic{Severity: SeverityError, Path: path, Message: fmt.Sprintf(format, args...)})
}

func (v *validator) warnf(path, format string, args ...any) {
	v.diags = append(v.diags, Diagnostic{Severity: SeverityWarning, Path: path, Message: fmt.Sprintf(format, args...)})
}

func (v *validator) schemaIssues(issues []jsonschema.Issue) {
	for _, is := range issues {
		v.errorf(is.Path, "%s", is.Message)
	}
}

func (v *validator) connector(c *Connector) {
	if c.APIVersion != APIVersion {
		v.errorf("apiVersion", "must be %q", APIVersion)
	}
	if c.Kind != Kind {
		v.errorf("kind", "must be %q", Kind)
	}
	if !connectorIDPattern.MatchString(c.Metadata.ID) {
		v.errorf("metadata.id", "must be 1-64 lowercase letters, digits or dashes")
	}
	if strings.TrimSpace(c.Metadata.Name) == "" {
		v.errorf("metadata.name", "is required")
	}
	if c.Metadata.Version != "" && !semverPattern.MatchString(c.Metadata.Version) {
		v.errorf("metadata.version", "must be a semantic version such as 1.0.0")
	}
	v.connection(c)
	if len(c.Capabilities) == 0 {
		v.errorf("capabilities", "at least one capability is required")
	}
	if len(c.Capabilities) > MaxCapabilities {
		v.errorf("capabilities", "at most %d capabilities are supported", MaxCapabilities)
	}
	seen := map[string]bool{}
	enabled := 0
	for i := range c.Capabilities {
		cp := &c.Capabilities[i]
		path := fmt.Sprintf("capabilities[%s]", cp.ID)
		if seen[cp.ID] {
			v.errorf(path, "duplicate capability id")
		}
		seen[cp.ID] = true
		v.capability(c, cp, path)
		if cp.Enabled() {
			enabled++
		}
	}
	if len(c.Capabilities) > 0 && enabled == 0 {
		v.errorf("capabilities", "at least one capability must be enabled")
	}
	if hc := c.Connection.HealthCheck; hc != nil && hc.Capability != "" {
		cp, ok := c.Capability(hc.Capability)
		switch {
		case !ok:
			v.errorf("connection.healthCheck.capability", "unknown capability %q", hc.Capability)
		case len(cp.InputSchema.Required) > 0:
			v.errorf("connection.healthCheck.capability", "health check capability must not require parameters")
		}
	}
}

func (v *validator) connection(c *Connector) {
	conn := &c.Connection
	if !slices.Contains(Protocols, conn.Protocol) {
		v.errorf("connection.protocol", "unsupported protocol %q; supported: %s", conn.Protocol, strings.Join(Protocols, ", "))
	}
	v.schemaIssues(jsonschema.Check(conn.Configuration, "connection.configuration"))
	if conn.Configuration != nil {
		if conn.Configuration.Type != jsonschema.TypeObject {
			v.errorf("connection.configuration", "must be an object schema")
		}
		for _, name := range conn.Configuration.PropertyNames() {
			p := conn.Configuration.Properties[name]
			if !identPattern.MatchString(name) {
				v.errorf("connection.configuration."+name, "property names must be identifiers")
			}
			if p.Type == jsonschema.TypeObject || (p.Type == jsonschema.TypeArray && p.Items != nil && p.Items.Type != jsonschema.TypeString) {
				v.errorf("connection.configuration."+name, "nested configuration structures are not supported")
			}
			if p.Format == "password" {
				v.errorf("connection.configuration."+name, "declare credentials under connection.secrets instead of configuration")
			}
		}
	}
	secrets := map[string]bool{}
	for i, s := range conn.Secrets {
		p := fmt.Sprintf("connection.secrets[%d]", i)
		if !identPattern.MatchString(s.Name) {
			v.errorf(p, "secret names must be identifiers")
		}
		if secrets[s.Name] {
			v.errorf(p, "duplicate secret %q", s.Name)
		}
		secrets[s.Name] = true
	}
	auth := conn.Authentication
	needSecret := func(field, ref string) {
		if ref == "" {
			v.errorf("connection.authentication."+field, "is required for %s authentication", auth.Type)
		} else if !secrets[ref] {
			v.errorf("connection.authentication."+field, "references undeclared secret %q", ref)
		}
	}
	switch auth.Type {
	case AuthNone:
	case AuthBearer:
		needSecret("credentialRef", auth.CredentialRef)
	case AuthAPIKey:
		needSecret("credentialRef", auth.CredentialRef)
		if !headerNamePattern.MatchString(auth.Header) || IsForbiddenHeader(auth.Header) {
			v.errorf("connection.authentication.header", "%q is not an approved header name", auth.Header)
		}
	case AuthBasic:
		needSecret("usernameRef", auth.UsernameRef)
		needSecret("passwordRef", auth.PasswordRef)
	case AuthOAuth2:
		needSecret("clientIdRef", auth.ClientIDRef)
		needSecret("clientSecretRef", auth.ClientSecretRef)
		v.tokenURL("connection.authentication.tokenURL", auth.TokenURL)
		if len(auth.Scopes) > MaxScopes {
			v.errorf("connection.authentication.scopes", "at most %d scopes are supported", MaxScopes)
		}
		for i, sc := range auth.Scopes {
			if sc == "" || strings.ContainsAny(sc, " \t\r\n\"\\") {
				v.errorf(fmt.Sprintf("connection.authentication.scopes[%d]", i), "must be a non-empty scope token without spaces or quotes")
			}
		}
		if strings.ContainsAny(auth.Audience, "\r\n\x00") {
			v.errorf("connection.authentication.audience", "must not contain control characters")
		}
		switch auth.ClientAuthentication {
		case ClientAuthBasic, ClientAuthBody:
		default:
			v.errorf("connection.authentication.clientAuthentication", "must be basic or body")
		}
	default:
		v.errorf("connection.authentication.type", "unsupported authentication type %q", auth.Type)
	}
	if hc := conn.HealthCheck; hc != nil {
		if (hc.Capability == "") == (hc.Path == "") {
			v.errorf("connection.healthCheck", "set exactly one of capability or path")
		}
		if hc.Path != "" {
			v.checkPath("connection.healthCheck.path", hc.Path)
			if len(pathParamPattern.FindAllString(hc.Path, -1)) > 0 {
				v.errorf("connection.healthCheck.path", "must not contain parameters")
			}
		}
	}
	for i, h := range conn.AllowedHosts {
		if h == "" || strings.ContainsAny(h, "/?#@ ") {
			v.errorf(fmt.Sprintf("connection.allowedHosts[%d]", i), "must be a host name or host:port")
		}
	}
	if rl := conn.RateLimit; rl != nil {
		if rl.RequestsPerSecond <= 0 || rl.RequestsPerSecond > MaxRequestsPerSecond {
			v.errorf("connection.rateLimit.requestsPerSecond", "must be greater than 0 and at most %d", MaxRequestsPerSecond)
		}
		if rl.Burst < 1 || rl.Burst > MaxBurst {
			v.errorf("connection.rateLimit.burst", "must be between 1 and %d", MaxBurst)
		}
	}
}

// tokenURL accepts an absolute http(s) URL without credentials, query or
// fragment, or a path relative to the base URL. Whether plain HTTP or a
// private destination is reachable is decided by the network policy at run
// time.
func (v *validator) tokenURL(field, raw string) {
	if raw == "" {
		v.errorf(field, "is required for %s authentication", AuthOAuth2)
		return
	}
	if strings.HasPrefix(raw, "/") {
		v.checkPath(field, raw)
		return
	}
	u, err := url.Parse(raw)
	switch {
	case err != nil || u.Host == "":
		v.errorf(field, "must be an absolute URL or a path starting with /")
	case u.Scheme != "https" && u.Scheme != "http":
		v.errorf(field, "must use https")
	case u.User != nil:
		v.errorf(field, "must not contain credentials")
	case u.RawQuery != "" || u.Fragment != "":
		v.errorf(field, "must not contain a query string or fragment")
	case u.Scheme == "http":
		v.warnf(field, "uses plain HTTP; it only works where the operator allows HTTP")
	}
}

func (v *validator) checkPath(field, p string) {
	switch {
	case !strings.HasPrefix(p, "/"):
		v.errorf(field, "must start with /")
	case strings.Contains(p, "//") || strings.Contains(p, "/../") || strings.HasSuffix(p, "/..") || strings.Contains(p, "/./"):
		v.errorf(field, "must not contain empty or relative segments")
	case strings.ContainsAny(p, "?#\\ \t\r\n"):
		v.errorf(field, "must not contain a query string, fragment, backslash or whitespace")
	}
}

func (v *validator) capability(c *Connector, cp *Capability, path string) {
	if !capabilityIDPattern.MatchString(cp.ID) {
		v.errorf(path+".id", "must start with a letter and contain only letters, digits, _ . -")
	}
	if cp.Type != CapabilityQuery && cp.Type != CapabilityResource {
		v.errorf(path+".type", "unsupported capability type %q", cp.Type)
	}
	in := cp.InputSchema
	v.schemaIssues(jsonschema.Check(in, path+".inputSchema"))
	if in.Type != jsonschema.TypeObject {
		v.errorf(path+".inputSchema", "must be an object schema")
	}
	for _, name := range in.PropertyNames() {
		p := in.Properties[name]
		if !identPattern.MatchString(name) {
			v.errorf(path+".inputSchema."+name, "parameter names must be identifiers")
		}
		if p.Type == jsonschema.TypeObject {
			v.errorf(path+".inputSchema."+name, "object parameters are not supported")
		}
		if p.Type == jsonschema.TypeArray && p.Items != nil && p.Items.Type == jsonschema.TypeObject {
			v.errorf(path+".inputSchema."+name, "arrays of objects are not supported")
		}
		if o := p.Options; o != nil {
			if lc, ok := c.Capability(o.Capability); !ok {
				v.errorf(path+".inputSchema."+name+".x-options", "unknown capability %q", o.Capability)
			} else if lc.ID == cp.ID {
				v.errorf(path+".inputSchema."+name+".x-options", "a capability cannot look up its own options")
			} else {
				for k, sibling := range o.Parameters {
					op := path + ".inputSchema." + name + ".x-options.parameters." + k
					if lc.InputSchema == nil || lc.InputSchema.Properties[k] == nil {
						v.errorf(op, "%q is not a parameter of %q", k, lc.ID)
					}
					if sibling == name || cp.InputSchema.Properties[sibling] == nil {
						v.errorf(op, "%q must name another parameter of this capability", sibling)
					}
				}
			}
		}
	}

	ex := cp.Execution
	ep := path + ".execution"
	if ex.Protocol != c.Connection.Protocol {
		v.errorf(ep+".protocol", "must match the connection protocol %q", c.Connection.Protocol)
	}
	if ex.Method != http.MethodGet {
		v.errorf(ep+".method", "only GET is supported; write operations are disabled")
	}
	if cp.Policy != nil && !cp.Policy.ReadOnly {
		v.errorf(path+".policy.readOnly", "must be true; only read-only capabilities are supported")
	}
	v.checkPath(ep+".path", ex.Path)
	placeholders := map[string]bool{}
	for _, m := range pathParamPattern.FindAllStringSubmatch(ex.Path, -1) {
		if !placeholderPattern.MatchString(m[1]) {
			v.errorf(ep+".path", "invalid path parameter %q", m[1])
			continue
		}
		placeholders[m[1]] = true
		if _, ok := ex.PathParameters[m[1]]; !ok {
			v.errorf(ep+".pathParameters", "missing binding for path parameter %q", m[1])
		}
	}
	for name, b := range ex.PathParameters {
		if !placeholders[name] {
			v.errorf(ep+".pathParameters."+name, "is not used in the path")
		}
		v.binding(c, cp, ep+".pathParameters."+name, b)
		if strings.HasPrefix(b.From, "input.") {
			if p := in.Properties[strings.TrimPrefix(b.From, "input.")]; p != nil && !in.IsRequired(strings.TrimPrefix(b.From, "input.")) && p.Default == nil {
				v.warnf(ep+".pathParameters."+name, "path parameter is bound to an optional input without a default")
			}
		}
	}
	for name, b := range ex.QueryParameters {
		if name == "" || len(name) > 128 || strings.ContainsAny(name, "&=#?") {
			v.errorf(ep+".queryParameters", "invalid query parameter name %q", name)
		}
		v.binding(c, cp, ep+".queryParameters."+name, b)
	}
	for name, b := range ex.Headers {
		if !headerNamePattern.MatchString(name) || IsForbiddenHeader(name) {
			v.errorf(ep+".headers."+name, "is not an approved request header")
		}
		v.binding(c, cp, ep+".headers."+name, b)
	}
	if pg := ex.Pagination; pg != nil {
		v.pagination(ep+".pagination", pg)
	}

	out := cp.Output
	op := path + ".output"
	if out.Format != FormatTable && out.Format != FormatTimeSeries {
		v.errorf(op+".format", "unsupported output format %q", out.Format)
	}
	if out.Extraction.Type != "jsonpath" {
		v.errorf(op+".extraction.type", "unsupported extraction type %q", out.Extraction.Type)
	}
	if _, err := jsonpath.Compile(out.Extraction.Expression); err != nil {
		v.errorf(op+".extraction.expression", "%v", err)
	}
	if len(out.Fields) == 0 {
		v.errorf(op+".fields", "at least one output field is required")
	}
	if len(out.Fields) > MaxFields {
		v.errorf(op+".fields", "at most %d fields are supported", MaxFields)
	}
	names := map[string]bool{}
	hasTime := false
	for i, f := range out.Fields {
		fp := fmt.Sprintf("%s.fields[%d]", op, i)
		if strings.TrimSpace(f.Name) == "" {
			v.errorf(fp+".name", "is required")
		}
		if names[f.Name] {
			v.errorf(fp+".name", "duplicate field %q", f.Name)
		}
		names[f.Name] = true
		switch f.Type {
		case FieldString, FieldBoolean, FieldInt64, FieldFloat64:
		case FieldTime:
			hasTime = true
		default:
			v.errorf(fp+".type", "unsupported field type %q", f.Type)
		}
		if p, err := jsonpath.Compile(f.Source); err != nil {
			v.errorf(fp+".source", "%v", err)
		} else if p.HasWildcard() {
			v.errorf(fp+".source", "field sources must select a single value")
		}
	}
	if out.Format == FormatTimeSeries && !hasTime {
		v.errorf(op+".format", "time series output requires a time field")
	}

	if pol := cp.Policy; pol != nil {
		pp := path + ".policy"
		if pol.Timeout != "" {
			d, err := time.ParseDuration(pol.Timeout)
			switch {
			case err != nil:
				v.errorf(pp+".timeout", "invalid duration %q", pol.Timeout)
			case d <= 0 || d > MaxTimeout:
				v.errorf(pp+".timeout", "must be between 0s and %s", MaxTimeout)
			}
		}
		if pol.MaxRows < 0 || pol.MaxRows > MaxRows {
			v.errorf(pp+".maxRows", "must be between 0 and %d", MaxRows)
		}
		if pol.MaxResponseBytes < 0 || pol.MaxResponseBytes > MaxResponseBytes {
			v.errorf(pp+".maxResponseBytes", "must be between 0 and %d", MaxResponseBytes)
		}
		if pol.MaxRequests < 0 || pol.MaxRequests > MaxRequests {
			v.errorf(pp+".maxRequests", "must be between 0 and %d", MaxRequests)
		}
		if pol.Retry != nil && (pol.Retry.MaxRetries < 0 || pol.Retry.MaxRetries > MaxRetries) {
			v.errorf(pp+".retry.maxRetries", "must be between 0 and %d", MaxRetries)
		}
		if pol.CacheTTL != "" {
			d, err := time.ParseDuration(pol.CacheTTL)
			switch {
			case err != nil:
				v.errorf(pp+".cacheTTL", "invalid duration %q", pol.CacheTTL)
			case d < 0 || d > MaxCacheTTL:
				v.errorf(pp+".cacheTTL", "must be between 0s and %s", MaxCacheTTL)
			}
		}
	}
	if d := cp.Deprecated; d != nil && d.Replacement != "" {
		if _, ok := c.Capability(d.Replacement); !ok {
			v.warnf(path+".deprecated.replacement", "unknown capability %q", d.Replacement)
		}
	}
}

func (v *validator) binding(c *Connector, cp *Capability, path string, b Binding) {
	if (b.From == "") == (b.Value == nil) {
		v.errorf(path, "set exactly one of from or value")
		return
	}
	if b.Value != nil {
		switch b.Value.(type) {
		case string, float64, bool, int, int64:
		default:
			v.errorf(path+".value", "constant values must be scalars")
		}
		return
	}
	scope, name, _ := strings.Cut(b.From, ".")
	switch scope {
	case "input":
		if _, ok := cp.InputSchema.Properties[name]; !ok {
			v.errorf(path+".from", "unknown input parameter %q", name)
		}
	case "connection":
		if _, ok := c.Connection.Configuration.Properties[name]; !ok {
			v.errorf(path+".from", "unknown connection setting %q", name)
		}
	case "context":
		tr, field, _ := strings.Cut(name, ".")
		if tr != "timeRange" || !slices.Contains(TimeRangeExpressions, field) {
			v.errorf(path+".from", "unsupported context reference %q", b.From)
		}
	default:
		v.errorf(path+".from", "unsupported expression %q; use input.*, connection.* or context.timeRange.*", b.From)
	}
}

func (v *validator) pagination(path string, p *Pagination) {
	switch p.Type {
	case PaginationNone:
		return
	case PaginationPage, PaginationOffset:
		if p.Param == "" {
			v.errorf(path+".param", "is required")
		}
		if p.Size <= 0 {
			v.errorf(path+".size", "must be positive so that the last page can be detected")
		}
	case PaginationCursor:
		if p.Param == "" {
			v.errorf(path+".param", "is required")
		}
		if _, err := jsonpath.Compile(p.CursorPath); err != nil {
			v.errorf(path+".cursorPath", "%v", err)
		}
	default:
		v.errorf(path+".type", "unsupported pagination type %q", p.Type)
	}
	if p.MaxPages < 0 || p.MaxPages > MaxRequests {
		v.errorf(path+".maxPages", "must be between 0 and %d", MaxRequests)
	}
}

// Prepare parses, normalizes and validates a document in one step.
func Prepare(data []byte) (*Connector, Diagnostics, error) {
	c, err := Parse(data)
	if err != nil {
		return nil, nil, err
	}
	Normalize(c)
	d := Validate(c)
	return c, d, nil
}
