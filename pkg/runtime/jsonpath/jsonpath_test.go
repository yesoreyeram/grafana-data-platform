package jsonpath

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestGet(t *testing.T) {
	var doc any
	_ = json.Unmarshal([]byte(`{"a":{"b":[{"c":1},{"c":2}],"x y":3},"list":[10,20,30]}`), &doc)
	cases := []struct {
		expr string
		want []any
	}{
		{"$", []any{doc}},
		{"$.a.b[0].c", []any{1.0}},
		{"a.b[1].c", []any{2.0}},
		{"$.a.b[*].c", []any{1.0, 2.0}},
		{"$.a['x y']", []any{3.0}},
		{"$.list[-1]", []any{30.0}},
		{"$.missing", nil},
		{"$.list[9]", nil},
	}
	for _, tc := range cases {
		p, err := Compile(tc.expr)
		if err != nil {
			t.Fatalf("%s: %v", tc.expr, err)
		}
		if got := p.Get(doc); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %v want %v", tc.expr, got, tc.want)
		}
	}
}

func TestCompileRejects(t *testing.T) {
	for _, expr := range []string{"", "$..a", "$.a[?(@.x)]", "$.a[1:2]", "$.a[", "$.", "$.a[(1+1)]"} {
		if _, err := Compile(expr); err == nil {
			t.Errorf("%q: expected error", expr)
		}
	}
}

func FuzzCompile(f *testing.F) {
	f.Add("$.a.b[0]")
	f.Add("$['x'][*]")
	f.Fuzz(func(t *testing.T, expr string) {
		p, err := Compile(expr)
		if err != nil {
			return
		}
		p.Get(map[string]any{"a": []any{1, map[string]any{"b": 2}}})
	})
}
