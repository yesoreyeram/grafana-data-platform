package spec

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"go.yaml.in/yaml/v3"
)

// MaxDocumentBytes bounds connector documents accepted from users.
const MaxDocumentBytes = 1 << 20

// Parse decodes a JSON or YAML connector document. Unknown fields are
// rejected so that typos fail loudly instead of being silently ignored.
func Parse(data []byte) (*Connector, error) {
	if len(data) > MaxDocumentBytes {
		return nil, fmt.Errorf("connector document exceeds %d bytes", MaxDocumentBytes)
	}
	js, err := ToJSON(data)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(js))
	dec.DisallowUnknownFields()
	var c Connector
	if err := dec.Decode(&c); err != nil {
		return nil, fmt.Errorf("invalid connector document: %w", err)
	}
	return &c, nil
}

// ToJSON converts a JSON or YAML document into JSON bytes.
func ToJSON(data []byte) ([]byte, error) {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		return nil, fmt.Errorf("document is empty")
	}
	if trimmed[0] == '{' {
		if !json.Valid(trimmed) {
			return nil, fmt.Errorf("document is not valid JSON")
		}
		return trimmed, nil
	}
	v, err := DecodeYAML(trimmed)
	if err != nil {
		return nil, err
	}
	return json.Marshal(v)
}

// DecodeYAML decodes YAML into JSON-compatible values (map[string]any,
// []any and scalars). Aliases are rejected to avoid expansion attacks.
func DecodeYAML(data []byte) (any, error) {
	var node yaml.Node
	if err := yaml.Unmarshal(data, &node); err != nil {
		return nil, fmt.Errorf("document is not valid YAML: %w", err)
	}
	if node.Kind == 0 {
		return nil, fmt.Errorf("document is empty")
	}
	return convertNode(&node, 0)
}

func convertNode(n *yaml.Node, depth int) (any, error) {
	if depth > 64 {
		return nil, fmt.Errorf("YAML document is nested too deeply")
	}
	switch n.Kind {
	case yaml.DocumentNode:
		if len(n.Content) == 0 {
			return nil, nil
		}
		return convertNode(n.Content[0], depth+1)
	case yaml.AliasNode:
		return nil, fmt.Errorf("YAML aliases are not supported (line %d)", n.Line)
	case yaml.MappingNode:
		m := make(map[string]any, len(n.Content)/2)
		for i := 0; i+1 < len(n.Content); i += 2 {
			k := n.Content[i]
			if k.Kind != yaml.ScalarNode {
				return nil, fmt.Errorf("unsupported YAML key at line %d", k.Line)
			}
			if k.Value == "<<" {
				return nil, fmt.Errorf("YAML merge keys are not supported (line %d)", k.Line)
			}
			v, err := convertNode(n.Content[i+1], depth+1)
			if err != nil {
				return nil, err
			}
			m[k.Value] = v
		}
		return m, nil
	case yaml.SequenceNode:
		out := make([]any, 0, len(n.Content))
		for _, c := range n.Content {
			v, err := convertNode(c, depth+1)
			if err != nil {
				return nil, err
			}
			out = append(out, v)
		}
		return out, nil
	case yaml.ScalarNode:
		if n.Tag == "!!timestamp" {
			// Keep timestamps textual so they round-trip unchanged.
			return n.Value, nil
		}
		var v any
		if err := n.Decode(&v); err != nil {
			return nil, err
		}
		switch t := v.(type) {
		case int:
			return float64(t), nil
		case int64:
			return float64(t), nil
		case uint64:
			return float64(t), nil
		case map[string]any, []any:
			return nil, fmt.Errorf("unexpected scalar at line %d", n.Line)
		default:
			return t, nil
		}
	}
	return nil, fmt.Errorf("unsupported YAML node at line %d", n.Line)
}

// MarshalJSON returns the canonical, indented JSON encoding.
func MarshalJSON(c *Connector) ([]byte, error) {
	return json.MarshalIndent(c, "", "  ")
}

// MarshalYAML returns a YAML encoding with the same content as the JSON form.
func MarshalYAML(c *Connector) ([]byte, error) {
	js, err := json.Marshal(c)
	if err != nil {
		return nil, err
	}
	var node yaml.Node
	// JSON is a YAML subset: decoding into a node preserves key order.
	if err := yaml.Unmarshal(js, &node); err != nil {
		return nil, err
	}
	setBlockStyle(&node)
	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(&node); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func setBlockStyle(n *yaml.Node) {
	n.Style &^= yaml.FlowStyle
	if n.Kind == yaml.ScalarNode && n.Style == yaml.DoubleQuotedStyle && !strings.ContainsAny(n.Value, ":#{}[]&*!|>'\"%@`\n") && n.Tag == "!!str" {
		n.Style = 0
	}
	for _, c := range n.Content {
		setBlockStyle(c)
	}
}

// Checksum returns a stable SHA-256 digest of the canonical JSON encoding.
func Checksum(c *Connector) (string, error) {
	js, err := json.Marshal(c)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(js)
	return "sha256:" + hex.EncodeToString(sum[:]), nil
}

// Clone returns a deep copy.
func Clone(c *Connector) *Connector {
	js, err := json.Marshal(c)
	if err != nil {
		panic(err)
	}
	var out Connector
	if err := json.Unmarshal(js, &out); err != nil {
		panic(err)
	}
	return &out
}
