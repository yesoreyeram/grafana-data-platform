package observability

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// The plugin host only parses JSON log lines whose @timestamp uses its exact
// layout; otherwise lines appear unparsed in Grafana's logs.
func TestLoggerUsesPluginHostFormat(t *testing.T) {
	var buf bytes.Buffer
	NewLogger(&buf, "test").Info("hello", "connector", "orders")
	var line map[string]any
	if err := json.Unmarshal(buf.Bytes(), &line); err != nil {
		t.Fatal(err)
	}
	if line["@message"] != "hello" || line["@level"] != "info" || line["component"] != "test" || line["connector"] != "orders" {
		t.Fatalf("unexpected record: %v", line)
	}
	if _, err := time.Parse("2006-01-02T15:04:05.000000Z07:00", line["@timestamp"].(string)); err != nil {
		t.Fatalf("timestamp %q: %v", line["@timestamp"], err)
	}
}

func TestNewMetricsIsIdempotent(t *testing.T) {
	reg := prometheus.NewRegistry()
	a, b := NewMetrics(reg), NewMetrics(reg)
	a.LimitExceeded("rows")
	b.LimitExceeded("rows")
	mfs, err := reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, mf := range mfs {
		if mf.GetName() == "studio_execution_limit_exceeded_total" {
			if got := mf.GetMetric()[0].GetCounter().GetValue(); got != 2 {
				t.Fatalf("counter = %v, want 2 (collectors must be shared)", got)
			}
			return
		}
	}
	t.Fatal("metric not registered")
}
