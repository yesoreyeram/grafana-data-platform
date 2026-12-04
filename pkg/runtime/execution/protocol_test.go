package execution

import (
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Every protocol a definition may declare must have an adapter.
func TestEveryProtocolHasAnAdapter(t *testing.T) {
	for _, p := range spec.Protocols {
		a, ok := adapters[p]
		if !ok || a.execute == nil || a.explain == nil {
			t.Errorf("protocol %q has no complete adapter", p)
		}
	}
	for p := range adapters {
		found := false
		for _, q := range spec.Protocols {
			found = found || p == q
		}
		if !found {
			t.Errorf("adapter %q is not listed in spec.Protocols", p)
		}
	}
}
