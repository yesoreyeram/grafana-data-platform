// Package openapi discovers read-only capabilities from a documented subset
// of OpenAPI 3.x and produces an editable connector draft. Discovery never
// executes operations and never fetches external references.
package openapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonschema"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Bounds for untrusted specifications (design §17.6, §18.1).
const (
	MaxDocumentBytes = 5 << 20
	MaxOperations    = 500
	MaxRefDepth      = 32
	MaxFields        = 60
	maxText          = 2000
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

type discoverer struct {
	doc   map[string]any
	diags spec.Diagnostics
}

func (d *discoverer) warn(path, format string, args ...any) {
	d.diags = append(d.diags, spec.Diagnostic{Severity: spec.SeverityWarning, Path: path, Message: fmt.Sprintf(format, args...)})
}

func (d *discoverer) info(path, format string, args ...any) {
	d.diags = append(d.diags, spec.Diagnostic{Severity: spec.SeverityInfo, Path: path, Message: fmt.Sprintf(format, args...)})
}

// Discover parses an OpenAPI document (JSON or YAML).
func Discover(data []byte) (*Result, error) {
	if len(data) > MaxDocumentBytes {
		return nil, fmt.Errorf("specification exceeds %d bytes", MaxDocumentBytes)
	}
	js, err := spec.ToJSON(data)
	if err != nil {
		return nil, err
	}
	var doc map[string]any
	if err := json.Unmarshal(js, &doc); err != nil {
		return nil, fmt.Errorf("specification must be a JSON or YAML object")
	}
	version, _ := doc["openapi"].(string)
	if version == "" {
		if _, ok := doc["swagger"]; ok {
			return nil, fmt.Errorf("swagger 2.0 documents are not supported; convert the document to OpenAPI 3.x")
		}
		return nil, fmt.Errorf("the document has no openapi version field")
	}
	if !strings.HasPrefix(version, "3.") {
		return nil, fmt.Errorf("unsupported OpenAPI version %q; 3.0 and 3.1 are supported", version)
	}
	d := &discoverer{doc: doc}
	return d.run()
}

func (d *discoverer) run() (*Result, error) {
	res := &Result{}
	infoObj, _ := d.doc["info"].(map[string]any)
	title := clean(str(infoObj["title"]))
	if title == "" {
		title = "Imported API"
	}
	c := &spec.Connector{
		APIVersion: spec.APIVersion,
		Kind:       spec.Kind,
		Metadata: spec.Metadata{
			ID:          slug(title),
			Name:        title,
			Version:     "",
			Description: clean(str(infoObj["description"])),
		},
		Connection: spec.Connection{Protocol: "http"},
		Discovery:  &spec.Discovery{Provider: "openapi", Source: "imported-specification", Title: title, Version: clean(str(infoObj["version"]))},
	}

	// Servers become the default base URL.
	defaultBase := ""
	servers, _ := d.doc["servers"].([]any)
	for _, s := range servers {
		sm, _ := s.(map[string]any)
		u := str(sm["url"])
		if u == "" {
			continue
		}
		res.Servers = append(res.Servers, u)
		if pu, err := url.Parse(u); defaultBase == "" && err == nil && pu.IsAbs() && !strings.Contains(u, "{") {
			defaultBase = strings.TrimSuffix(u, "/")
		}
	}
	if defaultBase == "" && len(res.Servers) > 0 {
		d.warn("servers", "no absolute server URL without variables was found; set the base URL when configuring a connection")
	}
	baseSchema := &jsonschema.Schema{Type: jsonschema.TypeString, Format: "uri", Title: "Base URL", Description: "Root URL of the API"}
	if defaultBase != "" {
		baseSchema.Default = defaultBase
	}
	c.Connection.Configuration = &jsonschema.Schema{
		Type:       jsonschema.TypeObject,
		Required:   []string{"baseURL"},
		Properties: map[string]*jsonschema.Schema{"baseURL": baseSchema},
	}

	d.discoverAuth(c, res)

	paths, _ := d.doc["paths"].(map[string]any)
	pathKeys := make([]string, 0, len(paths))
	for k := range paths {
		pathKeys = append(pathKeys, k)
	}
	sort.Strings(pathKeys)
	usedIDs := map[string]bool{}
	methods := []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}
	count := 0
	for _, p := range pathKeys {
		item, ok := d.deref(paths[p], 0)
		if !ok {
			d.warn("paths."+p, "path item could not be resolved")
			continue
		}
		pathParams, _ := item["parameters"].([]any)
		for _, m := range methods {
			raw, ok := item[m]
			if !ok {
				continue
			}
			count++
			if count > MaxOperations {
				d.warn("paths", "only the first %d operations were imported", MaxOperations)
				break
			}
			opObj, _ := raw.(map[string]any)
			op, cp := d.operation(p, m, opObj, pathParams, usedIDs)
			res.Operations = append(res.Operations, op)
			if cp != nil {
				c.Capabilities = append(c.Capabilities, *cp)
			}
		}
	}
	if len(res.Operations) == 0 {
		d.warn("paths", "the specification declares no operations")
	}
	if len(c.Capabilities) == 0 && len(res.Operations) > 0 {
		d.warn("paths", "no supported read-only operations were found")
	}
	if hp := healthPath(c); hp != "" {
		c.Connection.HealthCheck = &spec.HealthCheck{Path: hp}
		d.info("connection.healthCheck", "using GET %s as the health check", hp)
	}
	spec.Normalize(c)
	res.Draft = c
	res.Diagnostics = d.diags
	return res, nil
}

func (d *discoverer) discoverAuth(c *spec.Connector, res *Result) {
	comps, _ := d.doc["components"].(map[string]any)
	schemes, _ := comps["securitySchemes"].(map[string]any)
	names := make([]string, 0, len(schemes))
	for k := range schemes {
		names = append(names, k)
	}
	sort.Strings(names)
	// Prefer schemes referenced by top-level security requirements.
	var preferred []string
	if sec, ok := d.doc["security"].([]any); ok {
		for _, req := range sec {
			if rm, ok := req.(map[string]any); ok {
				for k := range rm {
					preferred = append(preferred, k)
				}
			}
		}
	}
	sort.SliceStable(names, func(i, j int) bool {
		return slices.Contains(preferred, names[i]) && !slices.Contains(preferred, names[j])
	})
	chosen := false
	for _, name := range names {
		s, ok := d.deref(schemes[name], 0)
		if !ok {
			continue
		}
		typ := str(s["type"])
		scheme := strings.ToLower(str(s["scheme"]))
		as := AuthScheme{Name: name, Type: typ}
		var auth *spec.Authentication
		var secrets []spec.Secret
		switch {
		case typ == "http" && scheme == "bearer":
			as.Supported, as.Detail = true, "bearer token"
			auth = &spec.Authentication{Type: spec.AuthBearer, CredentialRef: "apiToken"}
			secrets = []spec.Secret{{Name: "apiToken", Title: "API token", Description: clean(str(s["description"])), Required: true}}
		case typ == "http" && scheme == "basic":
			as.Supported, as.Detail = true, "basic authentication"
			auth = &spec.Authentication{Type: spec.AuthBasic, UsernameRef: "username", PasswordRef: "password"}
			secrets = []spec.Secret{{Name: "username", Title: "Username", Required: true}, {Name: "password", Title: "Password", Required: true}}
		case typ == "apiKey" && str(s["in"]) == "header":
			header := str(s["name"])
			if spec.IsForbiddenHeader(header) && !strings.EqualFold(header, "authorization") {
				as.Detail = "header " + header + " is not an approved header"
				break
			}
			as.Supported, as.Detail = true, "API key in header "+header
			if strings.EqualFold(header, "authorization") {
				// An API key in the Authorization header is treated as a bearer-style token.
				auth = &spec.Authentication{Type: spec.AuthBearer, CredentialRef: "apiKey"}
			} else {
				auth = &spec.Authentication{Type: spec.AuthAPIKey, CredentialRef: "apiKey", Header: header}
			}
			secrets = []spec.Secret{{Name: "apiKey", Title: "API key", Description: clean(str(s["description"])), Required: true}}
		case typ == "apiKey":
			as.Detail = "API keys in " + str(s["in"]) + " are not supported; only headers are"
		case typ == "oauth2":
			flows, _ := s["flows"].(map[string]any)
			cc, ok := d.deref(flows["clientCredentials"], 0)
			if !ok {
				as.Detail = "only the OAuth 2.0 client credentials flow is supported; use a bearer token instead"
				break
			}
			tokenURL := str(cc["tokenUrl"])
			if tokenURL == "" {
				as.Detail = "the client credentials flow has no tokenUrl"
				break
			}
			as.Supported, as.Detail = true, "OAuth 2.0 client credentials"
			auth = &spec.Authentication{Type: spec.AuthOAuth2, TokenURL: tokenURL, ClientIDRef: "clientId", ClientSecretRef: "clientSecret",
				Scopes: d.requiredScopes(name, cc)}
			secrets = []spec.Secret{{Name: "clientId", Title: "Client ID", Required: true},
				{Name: "clientSecret", Title: "Client secret", Description: clean(str(s["description"])), Required: true}}
		case typ == "openIdConnect":
			as.Detail = "OpenID Connect discovery is not supported; use OAuth 2.0 client credentials or a bearer token"
		default:
			as.Detail = "unsupported scheme"
		}
		res.AuthSchemes = append(res.AuthSchemes, as)
		if !as.Supported {
			d.warn("components.securitySchemes."+name, "%s", as.Detail)
		}
		if auth != nil && !chosen {
			chosen = true
			c.Connection.Authentication = *auth
			c.Connection.Secrets = secrets
			d.info("components.securitySchemes."+name, "using %s authentication", as.Detail)
		}
	}
	if !chosen {
		c.Connection.Authentication = spec.Authentication{Type: spec.AuthNone}
	}
}

// requiredScopes returns the scopes that the document's security
// requirements ask for with the named scheme, or every declared scope of the
// flow when none are listed.
func (d *discoverer) requiredScopes(scheme string, flow map[string]any) []string {
	var scopes []string
	if sec, ok := d.doc["security"].([]any); ok {
		for _, req := range sec {
			rm, _ := req.(map[string]any)
			list, _ := rm[scheme].([]any)
			for _, v := range list {
				if s := str(v); s != "" && !slices.Contains(scopes, s) {
					scopes = append(scopes, s)
				}
			}
		}
	}
	if len(scopes) == 0 {
		declared, _ := flow["scopes"].(map[string]any)
		for k := range declared {
			scopes = append(scopes, k)
		}
		sort.Strings(scopes)
	}
	if len(scopes) > spec.MaxScopes {
		scopes = scopes[:spec.MaxScopes]
	}
	return scopes
}

// deref resolves local "#/..." references with a bounded depth.
func (d *discoverer) deref(v any, depth int) (map[string]any, bool) {
	m, ok := v.(map[string]any)
	if !ok {
		return nil, false
	}
	ref, ok := m["$ref"].(string)
	if !ok {
		return m, true
	}
	if depth >= MaxRefDepth {
		return nil, false
	}
	if !strings.HasPrefix(ref, "#/") {
		return nil, false // external references are never fetched
	}
	var cur any = d.doc
	for _, part := range strings.Split(ref[2:], "/") {
		part = strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
		part, err := url.PathUnescape(part)
		if err != nil {
			return nil, false
		}
		cm, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur = cm[part]
	}
	return d.deref(cur, depth+1)
}

var nonIdent = regexp.MustCompile(`[^A-Za-z0-9]+`)

func (d *discoverer) operation(path, method string, op map[string]any, pathParams []any, used map[string]bool) (Operation, *spec.Capability) {
	upper := strings.ToUpper(method)
	id := str(op["operationId"])
	id = sanitizeID(id)
	if id == "" {
		id = sanitizeID(method + " " + path)
	}
	for base, i := id, 2; used[id]; i++ {
		id = fmt.Sprintf("%s%d", base, i)
	}
	used[id] = true
	name := clean(str(op["summary"]))
	if name == "" {
		name = humanize(id)
	}
	o := Operation{ID: id, Method: upper, Path: path, Name: name, Description: clean(str(op["description"])), Provenance: spec.ProvenanceDeclared}
	for _, t := range asSlice(op["tags"]) {
		o.Tags = append(o.Tags, clean(str(t)))
	}
	if upper != http.MethodGet {
		o.Reasons = append(o.Reasons, "write and non-GET operations are excluded from the read-only execution model")
		return o, nil
	}
	if b, _ := op["deprecated"].(bool); b {
		o.Reasons = append(o.Reasons, "operation is marked deprecated")
	}

	cp := &spec.Capability{
		ID:          id,
		Name:        name,
		Description: firstNonEmpty(o.Description, name),
		Type:        spec.CapabilityQuery,
		Tags:        o.Tags,
		Provenance:  []string{spec.ProvenanceDeclared},
		InputSchema: &jsonschema.Schema{Type: jsonschema.TypeObject, Properties: map[string]*jsonschema.Schema{}},
		Execution: spec.Execution{
			Protocol: "http", Method: http.MethodGet, Path: path,
			PathParameters:  map[string]spec.Binding{},
			QueryParameters: map[string]spec.Binding{},
		},
		Policy: &spec.Policy{ReadOnly: true, Timeout: "10s"},
	}
	if b, _ := op["deprecated"].(bool); b {
		cp.Deprecated = &spec.Deprecation{Message: "deprecated in the API specification"}
	}

	// Operation parameters override path-level parameters with the same name and location.
	params := map[string]map[string]any{}
	var order []string
	for _, list := range [][]any{pathParams, asSlice(op["parameters"])} {
		for _, raw := range list {
			p, ok := d.deref(raw, 0)
			if !ok {
				o.Reasons = append(o.Reasons, "a parameter reference could not be resolved locally")
				return o, nil
			}
			key := str(p["in"]) + ":" + str(p["name"])
			if _, seen := params[key]; !seen {
				order = append(order, key)
			}
			params[key] = p
		}
	}
	paginationHint := false
	for _, key := range order {
		p := params[key]
		pname, in := str(p["name"]), str(p["in"])
		required, _ := p["required"].(bool)
		if in == "path" {
			required = true
		}
		inputName := sanitizeParam(pname)
		schema, why := d.convertSchema(p["schema"], 0)
		if schema == nil {
			msg := fmt.Sprintf("parameter %q: %s", pname, why)
			if required {
				o.Reasons = append(o.Reasons, msg)
				return o, nil
			}
			d.warn("paths."+path+"."+method, "%s; the optional parameter was skipped", msg)
			continue
		}
		if schema.Title == "" {
			schema.Title = humanize(pname)
		}
		if desc := clean(str(p["description"])); desc != "" {
			schema.Description = desc
		}
		if schema.Type == jsonschema.TypeArray {
			if explode, ok := p["explode"].(bool); ok && !explode {
				d.warn("paths."+path+"."+method, "parameter %q uses explode=false; values are sent as repeated parameters", pname)
			}
		}
		switch in {
		case "path":
			cp.Execution.PathParameters[pname] = spec.Binding{From: "input." + inputName}
		case "query":
			cp.Execution.QueryParameters[pname] = spec.Binding{From: "input." + inputName}
			if slices.Contains([]string{"page", "offset", "cursor", "next", "page_token", "pagetoken", "after"}, strings.ToLower(pname)) {
				paginationHint = true
			}
		case "header":
			if spec.IsForbiddenHeader(pname) {
				if required {
					o.Reasons = append(o.Reasons, fmt.Sprintf("required header %q is not an approved header", pname))
					return o, nil
				}
				continue
			}
			if cp.Execution.Headers == nil {
				cp.Execution.Headers = map[string]spec.Binding{}
			}
			cp.Execution.Headers[pname] = spec.Binding{From: "input." + inputName}
		default:
			if required {
				o.Reasons = append(o.Reasons, fmt.Sprintf("required %s parameter %q is not supported", in, pname))
				return o, nil
			}
			d.warn("paths."+path+"."+method, "%s parameter %q is not supported and was skipped", in, pname)
			continue
		}
		cp.InputSchema.Properties[inputName] = schema
		if required {
			cp.InputSchema.Required = append(cp.InputSchema.Required, inputName)
		}
		o.Parameters = append(o.Parameters, Param{Name: inputName, In: in, Type: schema.Type, Required: required, Enum: schema.Enum})
	}
	if hasBody := op["requestBody"]; hasBody != nil {
		o.Reasons = append(o.Reasons, "GET operations with request bodies are not supported")
		return o, nil
	}
	if paginationHint {
		d.warn("paths."+path+"."+method, "operation %q looks paginated; pagination requires manual configuration", id)
	}

	output, why := d.responseOutput(op)
	if output == nil {
		output = &spec.Output{Format: spec.FormatTable, Extraction: spec.Extraction{Type: "jsonpath", Expression: "$"},
			Fields: []spec.Field{{Name: "value", Source: "$", Type: spec.FieldString}}}
		d.warn("paths."+path+"."+method, "operation %q: %s; a placeholder mapping was generated and should be edited", id, why)
	}
	cp.Output = *output
	o.Fields = len(output.Fields)
	o.Supported = true
	return o, cp
}

// responseOutput derives an output mapping from the success response schema.
func (d *discoverer) responseOutput(op map[string]any) (*spec.Output, string) {
	responses, _ := op["responses"].(map[string]any)
	var resp map[string]any
	for _, code := range []string{"200", "201", "203", "2XX", "2xx", "default"} {
		if r, ok := d.deref(responses[code], 0); ok {
			resp = r
			break
		}
	}
	if resp == nil {
		return nil, "no success response is declared"
	}
	content, _ := resp["content"].(map[string]any)
	var media map[string]any
	for ct, m := range content {
		if strings.Contains(ct, "json") {
			media, _ = m.(map[string]any)
			break
		}
	}
	if media == nil {
		return nil, "the response has no JSON content"
	}
	schema, ok := d.deref(media["schema"], 0)
	if !ok {
		return nil, "the response schema could not be resolved"
	}
	expr := "$"
	items := schema
	switch str(schema["type"]) {
	case "array":
		items, _ = d.deref(schema["items"], 0)
	default:
		// Look for the first array-of-objects property: a common envelope shape.
		props, _ := schema["properties"].(map[string]any)
		keys := sortedKeys(props)
		for _, k := range keys {
			ps, ok := d.deref(props[k], 0)
			if ok && str(ps["type"]) == "array" {
				if it, ok := d.deref(ps["items"], 0); ok && (str(it["type"]) == "object" || it["properties"] != nil) {
					expr, items = "$."+k, it
					break
				}
			}
		}
	}
	if items == nil {
		return nil, "the response item schema could not be resolved"
	}
	var fields []spec.Field
	if str(items["type"]) == "object" || items["properties"] != nil {
		fields = d.fieldsFor(items, "$", "", 0)
	} else if t := fieldType(items); t != "" {
		fields = []spec.Field{{Name: "value", Source: "$", Type: t}}
	}
	if len(fields) == 0 {
		return nil, "no scalar response fields were found"
	}
	format := spec.FormatTable
	return &spec.Output{Format: format, Extraction: spec.Extraction{Type: "jsonpath", Expression: expr}, Fields: fields}, ""
}

func (d *discoverer) fieldsFor(obj map[string]any, source, prefix string, depth int) []spec.Field {
	props, _ := obj["properties"].(map[string]any)
	var fields []spec.Field
	for _, k := range sortedKeys(props) {
		if len(fields) >= MaxFields {
			break
		}
		ps, ok := d.deref(props[k], 0)
		if !ok {
			continue
		}
		name := prefix + k
		src := source + "." + k
		if !isSimpleKey(k) {
			src = source + "['" + strings.ReplaceAll(k, "'", "") + "']"
		}
		if (str(ps["type"]) == "object" || ps["properties"] != nil) && depth < 1 {
			fields = append(fields, d.fieldsFor(ps, src, name+"_", depth+1)...)
			continue
		}
		t := fieldType(ps)
		if t == "" {
			continue
		}
		f := spec.Field{Name: name, Source: src, Type: t}
		fields = append(fields, f)
	}
	return fields
}

func fieldType(s map[string]any) string {
	switch str(s["type"]) {
	case "string":
		if f := str(s["format"]); f == "date-time" || f == "date" {
			return spec.FieldTime
		}
		return spec.FieldString
	case "integer":
		return spec.FieldInt64
	case "number":
		return spec.FieldFloat64
	case "boolean":
		return spec.FieldBoolean
	}
	return ""
}

// convertSchema maps an OpenAPI parameter schema to the supported subset.
func (d *discoverer) convertSchema(raw any, depth int) (*jsonschema.Schema, string) {
	if raw == nil {
		return &jsonschema.Schema{Type: jsonschema.TypeString}, ""
	}
	m, ok := d.deref(raw, 0)
	if !ok {
		return nil, "schema reference could not be resolved locally"
	}
	for _, k := range []string{"oneOf", "anyOf", "allOf", "not"} {
		if _, ok := m[k]; ok {
			return nil, k + " schemas are not supported"
		}
	}
	typ := str(m["type"])
	if list, ok := m["type"].([]any); ok {
		// OpenAPI 3.1 nullable types: ["string", "null"].
		for _, t := range list {
			if s := str(t); s != "null" {
				typ = s
			}
		}
	}
	if typ == "" && m["enum"] != nil {
		typ = jsonschema.TypeString
	}
	s := &jsonschema.Schema{Type: typ, Title: clean(str(m["title"])), Description: clean(str(m["description"]))}
	switch typ {
	case jsonschema.TypeString, jsonschema.TypeInteger, jsonschema.TypeNumber, jsonschema.TypeBoolean:
	case jsonschema.TypeArray:
		if depth > 0 {
			return nil, "nested arrays are not supported"
		}
		items, why := d.convertSchema(m["items"], depth+1)
		if items == nil {
			return nil, why
		}
		if items.Type != jsonschema.TypeString && items.Type != jsonschema.TypeInteger && items.Type != jsonschema.TypeNumber {
			return nil, "only arrays of strings or numbers are supported"
		}
		s.Items = items
	case "object":
		return nil, "object parameters are not supported"
	default:
		return nil, fmt.Sprintf("unsupported schema type %q", typ)
	}
	switch f := str(m["format"]); f {
	case "date", "date-time", "uri", "email", "int32", "int64", "float", "double":
		s.Format = f
	}
	for _, e := range asSlice(m["enum"]) {
		if e != nil {
			s.Enum = append(s.Enum, e)
		}
	}
	if def, ok := m["default"]; ok && def != nil {
		if _, isMap := def.(map[string]any); !isMap {
			s.Default = def
		}
	}
	s.Minimum = num(m["minimum"])
	s.Maximum = num(m["maximum"])
	s.MinLength = intPtr(m["minLength"])
	s.MaxLength = intPtr(m["maxLength"])
	if p := str(m["pattern"]); p != "" && len(p) <= 512 {
		if _, err := regexp.Compile(p); err == nil {
			s.Pattern = p
		}
	}
	if issues := jsonschema.Check(s, ""); len(issues) > 0 {
		// Drop constraints that do not survive validation rather than the parameter.
		s.Default, s.Pattern = nil, ""
		if len(jsonschema.Check(s, "")) > 0 {
			return nil, issues[0].Message
		}
	}
	return s, ""
}

func sanitizeID(s string) string {
	parts := nonIdent.Split(strings.TrimSpace(s), -1)
	var b strings.Builder
	for i, p := range parts {
		if p == "" {
			continue
		}
		if b.Len() == 0 {
			b.WriteString(strings.ToLower(p[:1]) + p[1:])
		} else {
			b.WriteString(strings.ToUpper(p[:1]) + p[1:])
		}
		_ = i
	}
	out := b.String()
	if out == "" || !unicode.IsLetter(rune(out[0])) {
		out = "op" + out
	}
	if len(out) > 128 {
		out = out[:128]
	}
	return out
}

func sanitizeParam(s string) string {
	out := nonIdent.ReplaceAllString(s, "_")
	out = strings.Trim(out, "_")
	if out == "" || (out[0] >= '0' && out[0] <= '9') {
		out = "p_" + out
	}
	if len(out) > 64 {
		out = out[:64]
	}
	return out
}

func slug(s string) string {
	out := strings.Trim(nonIdent.ReplaceAllString(strings.ToLower(s), "-"), "-")
	if len(out) > 64 {
		out = strings.Trim(out[:64], "-")
	}
	if out == "" {
		out = "connector"
	}
	return out
}

var camelBoundary = regexp.MustCompile(`([a-z0-9])([A-Z])`)

func humanize(id string) string {
	s := camelBoundary.ReplaceAllString(id, "$1 $2")
	s = strings.NewReplacer("_", " ", "-", " ").Replace(s)
	s = strings.TrimSpace(strings.ToLower(s))
	if s == "" {
		return id
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// clean removes control characters and bounds length. Descriptions are
// always rendered as plain text by the frontend.
func clean(s string) string {
	s = strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' {
			return r
		}
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	if len(s) > maxText {
		s = s[:maxText] + "…"
	}
	return s
}

func isSimpleKey(k string) bool {
	for _, r := range k {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' && r != '-' {
			return false
		}
	}
	return k != ""
}

func str(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return fmt.Sprint(t)
	}
	return ""
}

func num(v any) *float64 {
	if f, ok := v.(float64); ok {
		return &f
	}
	return nil
}

func intPtr(v any) *int {
	if f, ok := v.(float64); ok && f >= 0 {
		i := int(f)
		return &i
	}
	return nil
}

func asSlice(v any) []any {
	s, _ := v.([]any)
	return s
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// healthPaths are conventional health endpoints, in order of preference.
var healthPaths = []string{"/health", "/healthz", "/status", "/ping"}

// healthPath returns a conventional, parameterless health endpoint among the
// discovered read-only operations, if there is one.
func healthPath(c *spec.Connector) string {
	for _, hp := range healthPaths {
		for _, cp := range c.Capabilities {
			if strings.EqualFold(cp.Execution.Path, hp) {
				return cp.Execution.Path
			}
		}
	}
	return ""
}
