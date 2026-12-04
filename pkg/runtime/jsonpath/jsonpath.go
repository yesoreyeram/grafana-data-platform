// Package jsonpath evaluates a deliberately small, bounded JSONPath subset:
//
//	$                 the root value
//	$.a.b             child members
//	$['a b']          quoted child members
//	$.a[0]            array index (negative indexes count from the end)
//	$.a[*].b          wildcard over array elements or object values
//
// A leading "$" is optional, so "a.b" is equivalent to "$.a.b". Filters,
// recursive descent, slices and script expressions are intentionally not
// supported.
package jsonpath

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// MaxSegments bounds the length of an expression.
const MaxSegments = 32

type segment struct {
	name     string
	index    int
	isIndex  bool
	wildcard bool
}

// Path is a compiled expression.
type Path struct {
	raw      string
	segments []segment
}

// String returns the source expression.
func (p *Path) String() string { return p.raw }

// HasWildcard reports whether the path can produce multiple values.
func (p *Path) HasWildcard() bool {
	for _, s := range p.segments {
		if s.wildcard {
			return true
		}
	}
	return false
}

// Compile parses an expression.
func Compile(expr string) (*Path, error) {
	raw := expr
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return nil, fmt.Errorf("empty expression")
	}
	if strings.HasPrefix(expr, "$") {
		expr = expr[1:]
	} else {
		expr = "." + expr
	}
	var segs []segment
	for len(expr) > 0 {
		switch {
		case strings.HasPrefix(expr, ".."):
			return nil, fmt.Errorf("recursive descent is not supported")
		case expr[0] == '.':
			expr = expr[1:]
			end := strings.IndexAny(expr, ".[")
			if end < 0 {
				end = len(expr)
			}
			name := expr[:end]
			if name == "" {
				return nil, fmt.Errorf("empty member name in %q", raw)
			}
			if name == "*" {
				segs = append(segs, segment{wildcard: true})
			} else {
				segs = append(segs, segment{name: name})
			}
			expr = expr[end:]
		case expr[0] == '[':
			end := strings.Index(expr, "]")
			if end < 0 {
				return nil, fmt.Errorf("unterminated bracket in %q", raw)
			}
			inner := strings.TrimSpace(expr[1:end])
			expr = expr[end+1:]
			switch {
			case inner == "*":
				segs = append(segs, segment{wildcard: true})
			case len(inner) >= 2 && (inner[0] == '\'' || inner[0] == '"') && inner[len(inner)-1] == inner[0]:
				segs = append(segs, segment{name: inner[1 : len(inner)-1]})
			default:
				i, err := strconv.Atoi(inner)
				if err != nil {
					return nil, fmt.Errorf("unsupported bracket expression [%s]", inner)
				}
				segs = append(segs, segment{index: i, isIndex: true})
			}
		default:
			return nil, fmt.Errorf("unexpected %q in %q", expr[0], raw)
		}
		if len(segs) > MaxSegments {
			return nil, fmt.Errorf("expression has more than %d segments", MaxSegments)
		}
	}
	return &Path{raw: raw, segments: segs}, nil
}

// Get evaluates the path. With wildcards it returns all matches; without
// wildcards it returns at most one value. Missing members produce no match.
func (p *Path) Get(root any) []any {
	current := []any{root}
	for _, s := range p.segments {
		var next []any
		for _, v := range current {
			switch {
			case s.wildcard:
				switch t := v.(type) {
				case []any:
					next = append(next, t...)
				case map[string]any:
					keys := make([]string, 0, len(t))
					for k := range t {
						keys = append(keys, k)
					}
					sort.Strings(keys)
					for _, k := range keys {
						next = append(next, t[k])
					}
				}
			case s.isIndex:
				if arr, ok := v.([]any); ok {
					i := s.index
					if i < 0 {
						i += len(arr)
					}
					if i >= 0 && i < len(arr) {
						next = append(next, arr[i])
					}
				}
			default:
				if m, ok := v.(map[string]any); ok {
					if val, ok := m[s.name]; ok {
						next = append(next, val)
					}
				}
			}
		}
		current = next
	}
	return current
}

// First returns the first match and whether one existed.
func (p *Path) First(root any) (any, bool) {
	r := p.Get(root)
	if len(r) == 0 {
		return nil, false
	}
	return r[0], true
}
