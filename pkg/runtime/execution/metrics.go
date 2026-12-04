package execution

import "time"

// Recorder receives execution telemetry. Labels passed to it are always
// drawn from small, bounded sets (outcomes, error categories, status classes).
type Recorder interface {
	ExecutionStarted()
	ExecutionFinished(outcome string, d time.Duration, rows int, bytes int64)
	UpstreamRequest(statusClass string, d time.Duration)
	PolicyDenied(kind string)
	LimitExceeded(limit string)
}

// NopRecorder discards telemetry.
type NopRecorder struct{}

func (NopRecorder) ExecutionStarted()                                   {}
func (NopRecorder) ExecutionFinished(string, time.Duration, int, int64) {}
func (NopRecorder) UpstreamRequest(string, time.Duration)               {}
func (NopRecorder) PolicyDenied(string)                                 {}
func (NopRecorder) LimitExceeded(string)                                {}
