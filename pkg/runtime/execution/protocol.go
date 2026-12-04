package execution

import "context"

// protocolAdapter executes and explains capabilities of one protocol. The
// shared pipeline (validation, bindings, limits, telemetry, caching) runs
// around it, so an adapter only turns a prepared run into requests and
// typed columns.
//
// Adding a protocol means adding it to spec.Protocols, its execution fields
// and validation to package spec, and an adapter here.
type protocolAdapter struct {
	execute func(r *run, ctx context.Context) error
	explain func(r *run) (*Plan, error)
}

var adapters = map[string]protocolAdapter{
	"http": {
		execute: (*run).executeHTTP,
		explain: (*run).explainHTTP,
	},
}
