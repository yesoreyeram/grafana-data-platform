// Package spec defines the declarative connector specification: the central
// contract shared by discovery, the registry, the execution runtime and the
// generated editors. JSON is the canonical serialization; YAML is accepted
// for authoring and export.
package spec

import (
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
)

// APIVersion and Kind identify connector documents.
const (
	APIVersion = "studio.grafana.io/v1alpha1"
	Kind       = "Connector"
)

// Connector is a reusable, credential-free description of an external system.
type Connector struct {
	APIVersion   string       `json:"apiVersion"`
	Kind         string       `json:"kind"`
	Metadata     Metadata     `json:"metadata"`
	Connection   Connection   `json:"connection"`
	Discovery    *Discovery   `json:"discovery,omitempty"`
	Capabilities []Capability `json:"capabilities"`
}

// Metadata identifies a connector.
type Metadata struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Version       string   `json:"version,omitempty"`
	Description   string   `json:"description,omitempty"`
	Owner         string   `json:"owner,omitempty"`
	Tags          []string `json:"tags,omitempty"`
	Documentation string   `json:"documentation,omitempty"`
}

// Connection describes what a configured instance must provide.
type Connection struct {
	Protocol string `json:"protocol"`
	// Configuration is the non-secret configuration schema. It always
	// contains baseURL.
	Configuration  *jsonschema.Schema `json:"configuration,omitempty"`
	Authentication Authentication     `json:"authentication"`
	Secrets        []Secret           `json:"secrets,omitempty"`
	HealthCheck    *HealthCheck       `json:"healthCheck,omitempty"`
	// AllowedHosts optionally restricts destinations beyond the base URL host.
	AllowedHosts []string `json:"allowedHosts,omitempty"`
	// RateLimit bounds the request rate of each configured connection.
	RateLimit *RateLimit `json:"rateLimit,omitempty"`
}

// RateLimit is a client-side token bucket shared by every execution of one
// connection.
type RateLimit struct {
	// RequestsPerSecond is the sustained rate (may be fractional, e.g. 0.5).
	RequestsPerSecond float64 `json:"requestsPerSecond"`
	// Burst is the bucket size (default 1).
	Burst int `json:"burst,omitempty"`
}

// Authentication types.
const (
	AuthNone   = "none"
	AuthBearer = "bearer"
	AuthAPIKey = "apiKey"
	AuthBasic  = "basic"
	// AuthOAuth2 is the OAuth 2.0 client credentials grant (RFC 6749 §4.4).
	AuthOAuth2 = "oauth2ClientCredentials"
)

// OAuth 2.0 client authentication methods at the token endpoint.
const (
	ClientAuthBasic = "basic"
	ClientAuthBody  = "body"
)

// Authentication declares how credentials are applied. It references
// secrets by name; it never contains secret values.
type Authentication struct {
	Type          string `json:"type"`
	CredentialRef string `json:"credentialRef,omitempty"`
	// Header is the header name for apiKey authentication.
	Header string `json:"header,omitempty"`
	// Prefix is prepended to an apiKey value, for example "Token ".
	Prefix      string `json:"prefix,omitempty"`
	UsernameRef string `json:"usernameRef,omitempty"`
	PasswordRef string `json:"passwordRef,omitempty"`

	// TokenURL is the OAuth 2.0 token endpoint: an absolute https URL, or a
	// path relative to the connection's baseURL.
	TokenURL        string   `json:"tokenURL,omitempty"`
	ClientIDRef     string   `json:"clientIdRef,omitempty"`
	ClientSecretRef string   `json:"clientSecretRef,omitempty"`
	Scopes          []string `json:"scopes,omitempty"`
	// Audience is sent as the audience parameter when set (used by several
	// identity providers).
	Audience string `json:"audience,omitempty"`
	// ClientAuthentication is basic (default, HTTP Basic) or body (form
	// parameters).
	ClientAuthentication string `json:"clientAuthentication,omitempty"`
}

// Secret declares a credential slot that a connection fills securely.
type Secret struct {
	Name        string `json:"name"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	Required    bool   `json:"required,omitempty"`
}

// HealthCheck declares how connectivity is verified. Exactly one of
// Capability or Path is set.
type HealthCheck struct {
	Capability string `json:"capability,omitempty"`
	Path       string `json:"path,omitempty"`
}

// Discovery records where the definition came from.
type Discovery struct {
	Provider string `json:"provider"`
	Source   string `json:"source,omitempty"`
	Title    string `json:"title,omitempty"`
	Version  string `json:"version,omitempty"`
}

// Capability types.
const (
	CapabilityQuery    = "query"
	CapabilityResource = "resource"
)

// Provenance values.
const (
	ProvenanceDeclared = "declared"
	ProvenanceInferred = "inferred"
	ProvenanceAdapter  = "adapter-defined"
	ProvenanceManual   = "manual"
	ProvenanceVerified = "verified"
)

// Capability is a typed, read-only operation exposed by a connector.
type Capability struct {
	ID           string             `json:"id"`
	Name         string             `json:"name"`
	Description  string             `json:"description,omitempty"`
	Type         string             `json:"type"`
	Disabled     bool               `json:"disabled,omitempty"`
	Deprecated   *Deprecation       `json:"deprecated,omitempty"`
	Tags         []string           `json:"tags,omitempty"`
	Provenance   []string           `json:"provenance,omitempty"`
	InputSchema  *jsonschema.Schema `json:"inputSchema,omitempty"`
	Presentation *Presentation      `json:"presentation,omitempty"`
	Execution    Execution          `json:"execution"`
	Output       Output             `json:"output"`
	Policy       *Policy            `json:"policy,omitempty"`
	Examples     []Example          `json:"examples,omitempty"`
}

// Enabled reports whether the capability can be invoked.
func (c *Capability) Enabled() bool { return !c.Disabled }

// Deprecation marks a capability as discouraged.
type Deprecation struct {
	Message     string `json:"message,omitempty"`
	Replacement string `json:"replacement,omitempty"`
}

// Presentation carries UI hints. It never affects validation.
type Presentation struct {
	Fields map[string]FieldPresentation `json:"fields,omitempty"`
}

// FieldPresentation customizes a generated control.
type FieldPresentation struct {
	Widget      string `json:"widget,omitempty"`
	Label       string `json:"label,omitempty"`
	HelpText    string `json:"helpText,omitempty"`
	Placeholder string `json:"placeholder,omitempty"`
	Group       string `json:"group,omitempty"`
}

// Example is a documented invocation.
type Example struct {
	Name       string         `json:"name"`
	Parameters map[string]any `json:"parameters,omitempty"`
}

// Execution describes how to perform the capability over HTTP.
type Execution struct {
	Protocol        string             `json:"protocol"`
	Method          string             `json:"method"`
	Path            string             `json:"path"`
	PathParameters  map[string]Binding `json:"pathParameters,omitempty"`
	QueryParameters map[string]Binding `json:"queryParameters,omitempty"`
	Headers         map[string]Binding `json:"headers,omitempty"`
	Pagination      *Pagination        `json:"pagination,omitempty"`
}

// Binding resolves a request value either from a restricted expression or a
// constant. Expressions are one of input.<name>, connection.<name> or
// context.timeRange.{from,to,fromMs,toMs,fromUnix,toUnix}.
type Binding struct {
	From  string `json:"from,omitempty"`
	Value any    `json:"value,omitempty"`
}

// Pagination types.
const (
	PaginationNone   = "none"
	PaginationPage   = "page"
	PaginationOffset = "offset"
	PaginationCursor = "cursor"
)

// Pagination declares an explicit, bounded paging strategy.
type Pagination struct {
	Type string `json:"type"`
	// Param is the query parameter carrying the page number, offset or cursor.
	Param string `json:"param,omitempty"`
	// SizeParam and Size control the page size (page and offset strategies).
	SizeParam string `json:"sizeParam,omitempty"`
	Size      int    `json:"size,omitempty"`
	// Start is the first page number (page strategy, default 1).
	Start int `json:"start,omitempty"`
	// CursorPath locates the next cursor in the response (cursor strategy).
	CursorPath string `json:"cursorPath,omitempty"`
	// MaxPages bounds the number of requests.
	MaxPages int `json:"maxPages,omitempty"`
}

// Output formats.
const (
	FormatTable      = "table"
	FormatTimeSeries = "timeseries"
)

// Output describes how responses become typed records.
type Output struct {
	Format     string     `json:"format"`
	Extraction Extraction `json:"extraction"`
	Fields     []Field    `json:"fields"`
}

// Extraction locates the record list within the response.
type Extraction struct {
	Type       string `json:"type,omitempty"`
	Expression string `json:"expression"`
}

// Output field types.
const (
	FieldString  = "string"
	FieldBoolean = "boolean"
	FieldInt64   = "int64"
	FieldFloat64 = "float64"
	FieldTime    = "time"
)

// Field maps a value from each record into a typed column.
type Field struct {
	Name   string `json:"name"`
	Source string `json:"source"`
	Type   string `json:"type"`
	// Format for time fields: RFC3339 (default), unix, unixms, or a Go layout.
	Format   string `json:"format,omitempty"`
	Nullable *bool  `json:"nullable,omitempty"`
	Unit     string `json:"unit,omitempty"`
}

// IsNullable defaults to true.
func (f Field) IsNullable() bool { return f.Nullable == nil || *f.Nullable }

// Policy declares per-capability execution limits. Values are clamped to
// the runtime maximums.
type Policy struct {
	ReadOnly         bool   `json:"readOnly"`
	Timeout          string `json:"timeout,omitempty"`
	MaxRows          int    `json:"maxRows,omitempty"`
	MaxResponseBytes int64  `json:"maxResponseBytes,omitempty"`
	MaxRequests      int    `json:"maxRequests,omitempty"`
	// Retry configures retries of transient failures. Nil uses the default
	// (two retries).
	Retry *RetryPolicy `json:"retry,omitempty"`
	// CacheTTL caches results per connection, parameters and (when bound)
	// time range for this long (Go duration, at most 5m). Empty disables.
	CacheTTL string `json:"cacheTTL,omitempty"`
}

// RetryPolicy bounds retries of transient failures: connection errors and
// HTTP 429, 502, 503 and 504. Retries never extend the execution deadline.
type RetryPolicy struct {
	// MaxRetries is the number of retries after the first attempt (0–3).
	MaxRetries int `json:"maxRetries"`
}

// Capability returns the capability with the given ID.
func (c *Connector) Capability(id string) (*Capability, bool) {
	for i := range c.Capabilities {
		if c.Capabilities[i].ID == id {
			return &c.Capabilities[i], true
		}
	}
	return nil, false
}

// Secret returns the declared secret with the given name.
func (c *Connector) Secret(name string) (*Secret, bool) {
	for i := range c.Connection.Secrets {
		if c.Connection.Secrets[i].Name == name {
			return &c.Connection.Secrets[i], true
		}
	}
	return nil, false
}
