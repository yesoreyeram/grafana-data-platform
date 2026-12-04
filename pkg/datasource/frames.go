package datasource

import (
	"fmt"
	"sort"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/data"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// ToFrame converts a normalized result into a Grafana DataFrame. Every field
// is nullable so that missing values are represented explicitly.
func ToFrame(refID string, res *execution.Result) (*data.Frame, error) {
	frame := data.NewFrame(refID)
	frame.RefID = refID
	rows := res.Rows()
	order := make([]int, rows)
	for i := range order {
		order[i] = i
	}
	if res.Format == spec.FormatTimeSeries {
		// Time series must be sorted by their first time field.
		for _, c := range res.Columns {
			if c.Type == spec.FieldTime {
				vals := c.Values
				sort.SliceStable(order, func(a, b int) bool {
					ta, _ := vals[order[a]].(time.Time)
					tb, _ := vals[order[b]].(time.Time)
					return ta.Before(tb)
				})
				break
			}
		}
	}
	for _, c := range res.Columns {
		field, err := newField(c, order)
		if err != nil {
			return nil, err
		}
		if c.Unit != "" {
			field.Config = &data.FieldConfig{Unit: c.Unit}
		}
		frame.Fields = append(frame.Fields, field)
	}
	meta := &data.FrameMeta{
		PreferredVisualization: data.VisTypeTable,
		ExecutedQueryString:    fmt.Sprintf("%s v%s · %s", res.ConnectorID, res.ConnectorVersion, res.CapabilityID),
		Custom: map[string]any{
			"executionId":   res.Stats.ExecutionID,
			"requests":      res.Stats.Requests,
			"responseBytes": res.Stats.ResponseBytes,
			"durationMs":    res.Stats.Duration.Milliseconds(),
			"truncated":     res.Truncated,
		},
	}
	if res.Format == spec.FormatTimeSeries {
		meta.PreferredVisualization = data.VisTypeGraph
	}
	for _, n := range res.Notices {
		meta.Notices = append(meta.Notices, data.Notice{Severity: data.NoticeSeverityWarning, Text: n})
	}
	frame.Meta = meta
	return frame, nil
}

func newField(c execution.Column, order []int) (*data.Field, error) {
	n := len(order)
	switch c.Type {
	case spec.FieldString:
		v := make([]*string, n)
		for i, idx := range order {
			if s, ok := c.Values[idx].(string); ok {
				v[i] = &s
			}
		}
		return data.NewField(c.Name, nil, v), nil
	case spec.FieldBoolean:
		v := make([]*bool, n)
		for i, idx := range order {
			if b, ok := c.Values[idx].(bool); ok {
				v[i] = &b
			}
		}
		return data.NewField(c.Name, nil, v), nil
	case spec.FieldInt64:
		v := make([]*int64, n)
		for i, idx := range order {
			if x, ok := c.Values[idx].(int64); ok {
				v[i] = &x
			}
		}
		return data.NewField(c.Name, nil, v), nil
	case spec.FieldFloat64:
		v := make([]*float64, n)
		for i, idx := range order {
			if x, ok := c.Values[idx].(float64); ok {
				v[i] = &x
			}
		}
		return data.NewField(c.Name, nil, v), nil
	case spec.FieldTime:
		v := make([]*time.Time, n)
		for i, idx := range order {
			if x, ok := c.Values[idx].(time.Time); ok {
				v[i] = &x
			}
		}
		return data.NewField(c.Name, nil, v), nil
	}
	return nil, fmt.Errorf("unsupported field type %q", c.Type)
}
