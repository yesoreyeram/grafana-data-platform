package execution

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/jsonpath"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

var pathParamRe = regexp.MustCompile(`\{[^{}]*\}`)

func newExecutionID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return "exec-" + hex.EncodeToString(b[:])
}

// extractRecords applies the extraction expression. An array result yields
// its elements; any other value yields a single record.
func extractRecords(p *jsonpath.Path, doc any) []any {
	matches := p.Get(doc)
	if !p.HasWildcard() && len(matches) == 1 {
		switch t := matches[0].(type) {
		case []any:
			return t
		case nil:
			return nil
		default:
			return []any{t}
		}
	}
	return matches
}

type compiledField struct {
	spec.Field
	path *jsonpath.Path
}

type mapper struct {
	fields []compiledField
}

func newMapper(fields []spec.Field) (*mapper, error) {
	m := &mapper{}
	for _, f := range fields {
		p, err := jsonpath.Compile(f.Source)
		if err != nil {
			return nil, fmt.Errorf("field %q: %w", f.Name, err)
		}
		m.fields = append(m.fields, compiledField{Field: f, path: p})
	}
	return m, nil
}

func (m *mapper) columns() []Column {
	cols := make([]Column, len(m.fields))
	for i, f := range m.fields {
		cols[i] = Column{Name: f.Name, Type: f.Type, Unit: f.Unit, Values: []any{}}
	}
	return cols
}

func (m *mapper) appendRecords(cols []Column, records []any) error {
	base := 0
	if len(cols) > 0 {
		base = len(cols[0].Values)
	}
	for i, rec := range records {
		for j, f := range m.fields {
			raw, _ := f.path.First(rec)
			v, err := Convert(f.Field, raw)
			if err != nil {
				return &Error{Category: CategoryContract, Message: fmt.Sprintf("row %d, field %q: %v", base+i+1, f.Name, err)}
			}
			if v == nil && !f.IsNullable() {
				return &Error{Category: CategoryContract, Message: fmt.Sprintf("row %d, field %q: required value is missing", base+i+1, f.Name)}
			}
			cols[j].Values = append(cols[j].Values, v)
		}
	}
	return nil
}

// Convert applies the documented conversion rules for an output field. It
// returns nil for null or missing values and an error when a value cannot be
// converted deterministically.
func Convert(f spec.Field, raw any) (any, error) {
	if raw == nil {
		return nil, nil
	}
	switch f.Type {
	case spec.FieldString:
		switch t := raw.(type) {
		case string:
			return t, nil
		case json.Number:
			return t.String(), nil
		case bool:
			return strconv.FormatBool(t), nil
		case float64:
			return strconv.FormatFloat(t, 'f', -1, 64), nil
		default:
			b, err := json.Marshal(t)
			if err != nil {
				return nil, err
			}
			return string(b), nil
		}
	case spec.FieldBoolean:
		switch t := raw.(type) {
		case bool:
			return t, nil
		case string:
			b, err := strconv.ParseBool(strings.TrimSpace(t))
			if err != nil {
				return nil, fmt.Errorf("cannot convert %q to boolean", truncate(t))
			}
			return b, nil
		case json.Number:
			switch t.String() {
			case "0":
				return false, nil
			case "1":
				return true, nil
			}
		}
		return nil, fmt.Errorf("cannot convert %s to boolean", describe(raw))
	case spec.FieldInt64:
		s, ok := numericString(raw)
		if !ok {
			return nil, fmt.Errorf("cannot convert %s to int64", describe(raw))
		}
		if i, err := strconv.ParseInt(s, 10, 64); err == nil {
			return i, nil
		}
		fl, err := strconv.ParseFloat(s, 64)
		if err != nil || fl != math.Trunc(fl) || math.Abs(fl) > 1<<53 {
			return nil, fmt.Errorf("cannot convert %q to int64", truncate(s))
		}
		return int64(fl), nil
	case spec.FieldFloat64:
		s, ok := numericString(raw)
		if !ok {
			return nil, fmt.Errorf("cannot convert %s to float64", describe(raw))
		}
		fl, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(fl) || math.IsInf(fl, 0) {
			return nil, fmt.Errorf("cannot convert %q to float64", truncate(s))
		}
		return fl, nil
	case spec.FieldTime:
		return convertTime(f.Format, raw)
	}
	return nil, fmt.Errorf("unsupported field type %q", f.Type)
}

func convertTime(format string, raw any) (any, error) {
	switch strings.ToLower(format) {
	case "unix", "unixms", "unix_ms":
		s, ok := numericString(raw)
		if !ok {
			return nil, fmt.Errorf("cannot convert %s to a %s timestamp", describe(raw), format)
		}
		fl, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return nil, fmt.Errorf("cannot convert %q to a timestamp", truncate(s))
		}
		if strings.ToLower(format) == "unix" {
			return time.UnixMilli(int64(fl * 1000)).UTC(), nil
		}
		return time.UnixMilli(int64(fl)).UTC(), nil
	}
	s, ok := raw.(string)
	if !ok {
		return nil, fmt.Errorf("cannot convert %s to time; set format to unix or unixms for numeric timestamps", describe(raw))
	}
	layouts := []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05", "2006-01-02 15:04:05", time.DateOnly}
	if format != "" && !strings.EqualFold(format, "RFC3339") {
		layouts = []string{format}
	}
	for _, l := range layouts {
		if t, err := time.Parse(l, s); err == nil {
			return t.UTC(), nil
		}
	}
	return nil, fmt.Errorf("cannot parse %q as time", truncate(s))
}

func numericString(raw any) (string, bool) {
	switch t := raw.(type) {
	case json.Number:
		return t.String(), true
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64), true
	case int64:
		return strconv.FormatInt(t, 10), true
	case string:
		s := strings.TrimSpace(t)
		return s, s != ""
	}
	return "", false
}

func describe(v any) string {
	switch v.(type) {
	case map[string]any:
		return "an object"
	case []any:
		return "an array"
	case bool:
		return "a boolean"
	case string:
		return "a string"
	case json.Number, float64:
		return "a number"
	}
	return fmt.Sprintf("%T", v)
}

func truncate(s string) string {
	if len(s) > 40 {
		return s[:40] + "…"
	}
	return s
}
