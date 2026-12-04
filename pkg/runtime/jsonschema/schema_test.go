package jsonschema

import (
	"strings"
	"testing"
)

func f(v float64) *float64 { return &v }
func i(v int) *int         { return &v }

func testSchema() *Schema {
	return &Schema{
		Type:     TypeObject,
		Required: []string{"status"},
		Properties: map[string]*Schema{
			"status": {Type: TypeString, Enum: []any{"completed", "failed"}},
			"limit":  {Type: TypeInteger, Minimum: f(1), Maximum: f(1000), Default: float64(100)},
			"ratio":  {Type: TypeNumber},
			"active": {Type: TypeBoolean},
			"tags":   {Type: TypeArray, Items: &Schema{Type: TypeString, Enum: []any{"a", "b"}}},
			"name":   {Type: TypeString, MaxLength: i(5), Pattern: "^[a-z]+$"},
			"since":  {Type: TypeString, Format: "date-time"},
		},
	}
}

func TestNormalizeAppliesDefaultsAndCoerces(t *testing.T) {
	out, issues := NormalizeObject(testSchema(), map[string]any{
		"status": "failed", "ratio": "0.5", "active": "true", "tags": "a",
	})
	if len(issues) > 0 {
		t.Fatal(issues)
	}
	if out["limit"] != int64(100) || out["ratio"] != 0.5 || out["active"] != true {
		t.Fatalf("unexpected output %#v", out)
	}
	if tags := out["tags"].([]any); len(tags) != 1 || tags[0] != "a" {
		t.Fatalf("scalar should become a list: %#v", out["tags"])
	}
}

func TestNormalizeRejects(t *testing.T) {
	cases := map[string]struct {
		in   map[string]any
		want string
	}{
		"missing required": {map[string]any{}, "status: is required"},
		"enum":             {map[string]any{"status": "lost"}, "must be one of"},
		"range":            {map[string]any{"status": "failed", "limit": 5000}, "less than or equal"},
		"integer":          {map[string]any{"status": "failed", "limit": 1.5}, "expected an integer"},
		"unknown":          {map[string]any{"status": "failed", "evil": "x"}, "not a supported parameter"},
		"pattern":          {map[string]any{"status": "failed", "name": "AB"}, "pattern"},
		"length":           {map[string]any{"status": "failed", "name": "abcdefgh"}, "at most 5"},
		"array enum":       {map[string]any{"status": "failed", "tags": []any{"z"}}, "must be one of"},
		"date-time":        {map[string]any{"status": "failed", "since": "yesterday"}, "RFC 3339"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, issues := NormalizeObject(testSchema(), tc.in)
			var msgs []string
			for _, is := range issues {
				msgs = append(msgs, is.String())
			}
			if !strings.Contains(strings.Join(msgs, "|"), tc.want) {
				t.Fatalf("expected %q in %v", tc.want, msgs)
			}
		})
	}
}

func TestCheckSchema(t *testing.T) {
	bad := &Schema{Type: TypeObject, Required: []string{"x"}, Properties: map[string]*Schema{
		"a": {Type: "map"},
		"b": {Type: TypeInteger, Minimum: f(5), Maximum: f(1)},
		"c": {Type: TypeString, Pattern: "("},
		"d": {Type: TypeInteger, Default: "abc"},
	}}
	issues := Check(bad, "s")
	joined := ""
	for _, is := range issues {
		joined += is.String() + "\n"
	}
	for _, want := range []string{"unsupported type", "minimum is greater", "invalid pattern", "default", "required property \"x\""} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in:\n%s", want, joined)
		}
	}
}

func TestCheckDepth(t *testing.T) {
	s := &Schema{Type: TypeArray}
	cur := s
	for range MaxDepth + 2 {
		cur.Items = &Schema{Type: TypeArray}
		cur = cur.Items
	}
	cur.Items = &Schema{Type: TypeString}
	if issues := Check(s, ""); len(issues) == 0 {
		t.Fatal("expected depth issue")
	}
}
