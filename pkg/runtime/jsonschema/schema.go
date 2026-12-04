// Package jsonschema implements the documented JSON Schema subset used by
// connector definitions: object, string, integer, number, boolean and array
// types with enum, default, numeric ranges, string lengths, patterns and a
// few formats. It deliberately avoids $ref, composition keywords and
// conditional schemas so that validation stays bounded and predictable.
package jsonschema

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Supported type names.
const (
	TypeObject  = "object"
	TypeString  = "string"
	TypeInteger = "integer"
	TypeNumber  = "number"
	TypeBoolean = "boolean"
	TypeArray   = "array"
)

// MaxDepth bounds schema nesting to protect against hostile definitions.
const MaxDepth = 8

// Schema is the supported JSON Schema subset.
type Schema struct {
	Type        string             `json:"type,omitempty"`
	Title       string             `json:"title,omitempty"`
	Description string             `json:"description,omitempty"`
	Format      string             `json:"format,omitempty"`
	Enum        []any              `json:"enum,omitempty"`
	Default     any                `json:"default,omitempty"`
	Minimum     *float64           `json:"minimum,omitempty"`
	Maximum     *float64           `json:"maximum,omitempty"`
	MinLength   *int               `json:"minLength,omitempty"`
	MaxLength   *int               `json:"maxLength,omitempty"`
	Pattern     string             `json:"pattern,omitempty"`
	Items       *Schema            `json:"items,omitempty"`
	MinItems    *int               `json:"minItems,omitempty"`
	MaxItems    *int               `json:"maxItems,omitempty"`
	Properties  map[string]*Schema `json:"properties,omitempty"`
	Required    []string           `json:"required,omitempty"`
	ReadOnly    bool               `json:"readOnly,omitempty"`
	Deprecated  bool               `json:"deprecated,omitempty"`
	// Options declares a dynamic lookup: values come from another capability.
	Options *OptionsSource `json:"x-options,omitempty"`
}

// OptionsSource populates a parameter's choices from a resource capability.
type OptionsSource struct {
	Capability string `json:"capability"`
	ValueField string `json:"valueField"`
	LabelField string `json:"labelField,omitempty"`
	// Parameters fills the lookup's inputs from sibling parameters: keys are
	// the lookup capability's parameter names, values are names of
	// properties in the same schema. This makes dropdowns depend on other
	// fields, for example services filtered by the selected team.
	Parameters map[string]string `json:"parameters,omitempty"`
}

// Issue is a single validation problem located by a dotted path.
type Issue struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

func (i Issue) String() string {
	if i.Path == "" {
		return i.Message
	}
	return i.Path + ": " + i.Message
}

// PropertyNames returns property names in a stable order.
func (s *Schema) PropertyNames() []string {
	if s == nil {
		return nil
	}
	names := make([]string, 0, len(s.Properties))
	for k := range s.Properties {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

// IsRequired reports whether name is listed in Required.
func (s *Schema) IsRequired(name string) bool {
	if s == nil {
		return false
	}
	for _, r := range s.Required {
		if r == name {
			return true
		}
	}
	return false
}

var knownFormats = map[string]bool{"": true, "date": true, "date-time": true, "uri": true, "password": true, "email": true, "int32": true, "int64": true, "float": true, "double": true}

// Check validates the structure of a schema itself (not a value against it).
func Check(s *Schema, path string) []Issue {
	return check(s, path, 0)
}

func check(s *Schema, path string, depth int) []Issue {
	var issues []Issue
	add := func(format string, args ...any) {
		issues = append(issues, Issue{Path: path, Message: fmt.Sprintf(format, args...)})
	}
	if s == nil {
		add("schema is required")
		return issues
	}
	if depth > MaxDepth {
		add("schema nesting exceeds %d levels", MaxDepth)
		return issues
	}
	switch s.Type {
	case TypeObject, TypeString, TypeInteger, TypeNumber, TypeBoolean, TypeArray:
	case "":
		add("type is required")
	default:
		add("unsupported type %q", s.Type)
	}
	if !knownFormats[s.Format] {
		add("unsupported format %q", s.Format)
	}
	if s.Pattern != "" {
		if len(s.Pattern) > 512 {
			add("pattern is too long")
		} else if _, err := regexp.Compile(s.Pattern); err != nil {
			add("invalid pattern: %v", err)
		}
	}
	if s.Minimum != nil && s.Maximum != nil && *s.Minimum > *s.Maximum {
		add("minimum is greater than maximum")
	}
	if s.MinLength != nil && s.MaxLength != nil && *s.MinLength > *s.MaxLength {
		add("minLength is greater than maxLength")
	}
	for i, e := range s.Enum {
		if _, err := Coerce(&Schema{Type: s.Type}, e); err != nil && s.Type != TypeArray && s.Type != TypeObject {
			add("enum[%d]: %v", i, err)
		}
	}
	if s.Default != nil && s.Type != TypeObject {
		v, err := Coerce(s, s.Default)
		if err != nil {
			add("default: %v", err)
		} else if errs := Validate(s, v, path+".default"); len(errs) > 0 {
			add("default does not satisfy the schema: %s", errs[0].Message)
		}
	}
	if s.Options != nil && (s.Options.Capability == "" || s.Options.ValueField == "") {
		add("x-options requires capability and valueField")
	}
	switch s.Type {
	case TypeArray:
		if s.Items == nil {
			add("array schemas require items")
		} else {
			issues = append(issues, check(s.Items, path+".items", depth+1)...)
		}
	case TypeObject:
		for _, name := range s.PropertyNames() {
			issues = append(issues, check(s.Properties[name], path+"."+name, depth+1)...)
		}
		for _, r := range s.Required {
			if _, ok := s.Properties[r]; !ok {
				add("required property %q is not defined", r)
			}
		}
	}
	return issues
}

// Coerce converts loosely typed input (for example template variable strings
// or JSON numbers) into the canonical Go type for the schema:
// string, int64, float64, bool, []any or map[string]any.
func Coerce(s *Schema, v any) (any, error) {
	if v == nil {
		return nil, nil
	}
	if n, ok := v.(json.Number); ok {
		v = string(n)
		if s.Type != TypeString {
			f, err := strconv.ParseFloat(string(n), 64)
			if err != nil {
				return nil, fmt.Errorf("invalid number %q", n)
			}
			v = f
		}
	}
	switch s.Type {
	case TypeString:
		switch t := v.(type) {
		case string:
			return t, nil
		case float64:
			return strconv.FormatFloat(t, 'f', -1, 64), nil
		case int, int64, bool:
			return fmt.Sprint(t), nil
		}
		return nil, fmt.Errorf("expected a string")
	case TypeInteger:
		switch t := v.(type) {
		case int:
			return int64(t), nil
		case int64:
			return t, nil
		case float64:
			if t != math.Trunc(t) || math.IsInf(t, 0) || math.Abs(t) > 1<<53 {
				return nil, fmt.Errorf("expected an integer")
			}
			return int64(t), nil
		case string:
			i, err := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
			if err != nil {
				return nil, fmt.Errorf("expected an integer")
			}
			return i, nil
		}
		return nil, fmt.Errorf("expected an integer")
	case TypeNumber:
		switch t := v.(type) {
		case int:
			return float64(t), nil
		case int64:
			return float64(t), nil
		case float64:
			if math.IsNaN(t) || math.IsInf(t, 0) {
				return nil, fmt.Errorf("expected a finite number")
			}
			return t, nil
		case string:
			f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
			if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
				return nil, fmt.Errorf("expected a number")
			}
			return f, nil
		}
		return nil, fmt.Errorf("expected a number")
	case TypeBoolean:
		switch t := v.(type) {
		case bool:
			return t, nil
		case string:
			b, err := strconv.ParseBool(strings.TrimSpace(t))
			if err != nil {
				return nil, fmt.Errorf("expected a boolean")
			}
			return b, nil
		}
		return nil, fmt.Errorf("expected a boolean")
	case TypeArray:
		var items []any
		switch t := v.(type) {
		case []any:
			items = t
		case []string:
			for _, x := range t {
				items = append(items, x)
			}
		case string:
			// A single scalar (for example a template variable) becomes a one-element list.
			items = []any{t}
		default:
			return nil, fmt.Errorf("expected an array")
		}
		out := make([]any, 0, len(items))
		for i, it := range items {
			c, err := Coerce(s.Items, it)
			if err != nil {
				return nil, fmt.Errorf("item %d: %w", i, err)
			}
			out = append(out, c)
		}
		return out, nil
	case TypeObject:
		m, ok := v.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("expected an object")
		}
		return m, nil
	}
	return nil, fmt.Errorf("unsupported type %q", s.Type)
}

// Validate checks an already coerced value against the schema.
func Validate(s *Schema, v any, path string) []Issue {
	var issues []Issue
	add := func(format string, args ...any) {
		issues = append(issues, Issue{Path: path, Message: fmt.Sprintf(format, args...)})
	}
	if v == nil {
		return nil
	}
	if len(s.Enum) > 0 && s.Type != TypeArray && !enumContains(s, v) {
		add("must be one of %s", enumList(s.Enum))
		return issues
	}
	switch t := v.(type) {
	case string:
		n := len([]rune(t))
		if s.MinLength != nil && n < *s.MinLength {
			add("must be at least %d characters", *s.MinLength)
		}
		if s.MaxLength != nil && n > *s.MaxLength {
			add("must be at most %d characters", *s.MaxLength)
		}
		if s.Pattern != "" {
			if re, err := regexp.Compile(s.Pattern); err == nil && !re.MatchString(t) {
				add("must match pattern %s", s.Pattern)
			}
		}
		switch s.Format {
		case "date":
			if _, err := time.Parse(time.DateOnly, t); err != nil {
				add("must be a date (YYYY-MM-DD)")
			}
		case "date-time":
			if _, err := time.Parse(time.RFC3339, t); err != nil {
				add("must be an RFC 3339 date-time")
			}
		case "uri":
			if u, err := url.Parse(t); err != nil || u.Scheme == "" || u.Host == "" {
				add("must be an absolute URI")
			}
		}
	case int64:
		checkRange(s, float64(t), add)
	case float64:
		checkRange(s, t, add)
	case []any:
		if s.MinItems != nil && len(t) < *s.MinItems {
			add("must contain at least %d items", *s.MinItems)
		}
		if s.MaxItems != nil && len(t) > *s.MaxItems {
			add("must contain at most %d items", *s.MaxItems)
		}
		if s.Items != nil {
			for i, it := range t {
				issues = append(issues, Validate(s.Items, it, fmt.Sprintf("%s[%d]", path, i))...)
			}
		}
	case map[string]any:
		for _, r := range s.Required {
			if isEmpty(t[r]) {
				issues = append(issues, Issue{Path: join(path, r), Message: "is required"})
			}
		}
		for k, val := range t {
			if p, ok := s.Properties[k]; ok {
				issues = append(issues, Validate(p, val, join(path, k))...)
			}
		}
	}
	return issues
}

func checkRange(s *Schema, f float64, add func(string, ...any)) {
	if s.Minimum != nil && f < *s.Minimum {
		add("must be greater than or equal to %v", *s.Minimum)
	}
	if s.Maximum != nil && f > *s.Maximum {
		add("must be less than or equal to %v", *s.Maximum)
	}
}

// NormalizeObject applies defaults, coerces values, rejects unknown
// properties and validates the result. It never mutates the input.
func NormalizeObject(s *Schema, in map[string]any) (map[string]any, []Issue) {
	out := map[string]any{}
	var issues []Issue
	if s == nil {
		s = &Schema{Type: TypeObject}
	}
	for k, v := range in {
		p, ok := s.Properties[k]
		if !ok {
			issues = append(issues, Issue{Path: k, Message: "is not a supported parameter"})
			continue
		}
		if isEmpty(v) {
			continue
		}
		c, err := Coerce(p, v)
		if err != nil {
			issues = append(issues, Issue{Path: k, Message: err.Error()})
			continue
		}
		out[k] = c
	}
	for _, name := range s.PropertyNames() {
		p := s.Properties[name]
		if _, ok := out[name]; !ok && p.Default != nil {
			if c, err := Coerce(p, p.Default); err == nil {
				out[name] = c
			}
		}
	}
	if len(issues) > 0 {
		return nil, issues
	}
	if issues = Validate(s, out, ""); len(issues) > 0 {
		return nil, issues
	}
	return out, nil
}

func isEmpty(v any) bool {
	switch t := v.(type) {
	case nil:
		return true
	case string:
		return t == ""
	case []any:
		return len(t) == 0
	}
	return false
}

func enumContains(s *Schema, v any) bool {
	for _, e := range s.Enum {
		c, err := Coerce(&Schema{Type: s.Type, Items: s.Items}, e)
		if err == nil && c == v {
			return true
		}
	}
	return false
}

func enumList(values []any) string {
	parts := make([]string, 0, len(values))
	for _, v := range values {
		parts = append(parts, fmt.Sprint(v))
	}
	return strings.Join(parts, ", ")
}

func join(base, name string) string {
	if base == "" {
		return name
	}
	return base + "." + name
}
