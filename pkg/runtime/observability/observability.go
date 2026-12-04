// Package observability provides Prometheus metrics and structured logging
// for the runtime. Metric labels are restricted to small, bounded value sets.
package observability

import (
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// Metrics implements execution.Recorder with Prometheus collectors.
type Metrics struct {
	executions     *prometheus.CounterVec
	duration       *prometheus.HistogramVec
	upstream       *prometheus.CounterVec
	upstreamDur    prometheus.Histogram
	errors         *prometheus.CounterVec
	responseBytes  prometheus.Histogram
	rows           prometheus.Histogram
	policyDenials  *prometheus.CounterVec
	limitsExceeded *prometheus.CounterVec
	active         prometheus.Gauge
	Discovery      prometheus.Histogram
}

// NewMetrics registers collectors on reg (prometheus.DefaultRegisterer when nil).
// Registering twice on the same registerer reuses the existing collectors.
func NewMetrics(reg prometheus.Registerer) *Metrics {
	if reg == nil {
		reg = prometheus.DefaultRegisterer
	}
	m := &Metrics{
		executions:     prometheus.NewCounterVec(prometheus.CounterOpts{Name: "studio_query_executions_total", Help: "Capability executions by outcome."}, []string{"outcome"}),
		duration:       prometheus.NewHistogramVec(prometheus.HistogramOpts{Name: "studio_query_duration_seconds", Help: "Capability execution duration.", Buckets: prometheus.DefBuckets}, []string{"outcome"}),
		upstream:       prometheus.NewCounterVec(prometheus.CounterOpts{Name: "studio_upstream_requests_total", Help: "Upstream HTTP requests by status class."}, []string{"status_class"}),
		upstreamDur:    prometheus.NewHistogram(prometheus.HistogramOpts{Name: "studio_upstream_request_duration_seconds", Help: "Upstream HTTP request duration.", Buckets: prometheus.DefBuckets}),
		errors:         prometheus.NewCounterVec(prometheus.CounterOpts{Name: "studio_query_errors_total", Help: "Failed executions by error category."}, []string{"category"}),
		responseBytes:  prometheus.NewHistogram(prometheus.HistogramOpts{Name: "studio_response_bytes", Help: "Response bytes read per execution.", Buckets: prometheus.ExponentialBuckets(256, 4, 10)}),
		rows:           prometheus.NewHistogram(prometheus.HistogramOpts{Name: "studio_rows_returned", Help: "Rows returned per execution.", Buckets: prometheus.ExponentialBuckets(1, 4, 10)}),
		policyDenials:  prometheus.NewCounterVec(prometheus.CounterOpts{Name: "studio_policy_denials_total", Help: "Requests rejected by policy."}, []string{"kind"}),
		limitsExceeded: prometheus.NewCounterVec(prometheus.CounterOpts{Name: "studio_execution_limit_exceeded_total", Help: "Executions that hit a resource limit."}, []string{"limit"}),
		active:         prometheus.NewGauge(prometheus.GaugeOpts{Name: "studio_active_executions", Help: "Executions in progress."}),
		Discovery:      prometheus.NewHistogram(prometheus.HistogramOpts{Name: "studio_discovery_duration_seconds", Help: "OpenAPI discovery duration.", Buckets: prometheus.DefBuckets}),
	}
	m.executions = register(reg, m.executions)
	m.duration = register(reg, m.duration)
	m.upstream = register(reg, m.upstream)
	m.upstreamDur = register(reg, m.upstreamDur)
	m.errors = register(reg, m.errors)
	m.responseBytes = register(reg, m.responseBytes)
	m.rows = register(reg, m.rows)
	m.policyDenials = register(reg, m.policyDenials)
	m.limitsExceeded = register(reg, m.limitsExceeded)
	m.active = register(reg, m.active)
	m.Discovery = register(reg, m.Discovery)
	return m
}

func register[T prometheus.Collector](reg prometheus.Registerer, c T) T {
	if err := reg.Register(c); err != nil {
		var are prometheus.AlreadyRegisteredError
		if errors.As(err, &are) {
			if existing, ok := are.ExistingCollector.(T); ok {
				return existing
			}
		}
	}
	return c
}

// ExecutionStarted implements execution.Recorder.
func (m *Metrics) ExecutionStarted() { m.active.Inc() }

// ExecutionFinished implements execution.Recorder.
func (m *Metrics) ExecutionFinished(outcome string, d time.Duration, rows int, bytes int64) {
	m.active.Dec()
	label := "success"
	if outcome != "success" {
		label = "error"
		m.errors.WithLabelValues(outcome).Inc()
	}
	m.executions.WithLabelValues(label).Inc()
	m.duration.WithLabelValues(label).Observe(d.Seconds())
	m.rows.Observe(float64(rows))
	m.responseBytes.Observe(float64(bytes))
}

// UpstreamRequest implements execution.Recorder.
func (m *Metrics) UpstreamRequest(statusClass string, d time.Duration) {
	m.upstream.WithLabelValues(statusClass).Inc()
	m.upstreamDur.Observe(d.Seconds())
}

// PolicyDenied implements execution.Recorder.
func (m *Metrics) PolicyDenied(kind string) { m.policyDenials.WithLabelValues(kind).Inc() }

// LimitExceeded implements execution.Recorder.
func (m *Metrics) LimitExceeded(limit string) { m.limitsExceeded.WithLabelValues(limit).Inc() }

// hclogTimeFormat is the timestamp layout go-plugin expects in JSON logs.
const hclogTimeFormat = "2006-01-02T15:04:05.000000Z07:00"

// NewLogger returns a JSON slog logger whose records use the keys Grafana's
// plugin host understands (@level, @message, @timestamp), so plugin logs
// appear with the correct level in Grafana's own log output.
func NewLogger(w io.Writer, component string) *slog.Logger {
	if w == nil {
		w = os.Stderr
	}
	level := slog.LevelInfo
	if strings.EqualFold(os.Getenv("GF_PLUGIN_LOG_LEVEL"), "debug") {
		level = slog.LevelDebug
	}
	h := slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level: level,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) > 0 {
				return a
			}
			switch a.Key {
			case slog.TimeKey:
				// The plugin host parses exactly this layout; anything else is
				// logged as an unparsed line.
				a.Key = "@timestamp"
				a.Value = slog.StringValue(a.Value.Time().Format(hclogTimeFormat))
			case slog.LevelKey:
				a.Key = "@level"
				a.Value = slog.StringValue(strings.ToLower(a.Value.String()))
			case slog.MessageKey:
				a.Key = "@message"
			}
			return a
		},
	})
	return slog.New(h).With("component", component)
}
