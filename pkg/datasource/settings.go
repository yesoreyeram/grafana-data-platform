// Package datasource is the generic Grafana data source backend. Every
// configured instance embeds a validated connector snapshot and runs it with
// the shared execution runtime; no connector-specific code exists.
package datasource

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/execution"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Settings is the non-secret data source configuration (jsonData).
type Settings struct {
	// Connector is the pinned, validated connector snapshot.
	Connector *spec.Connector `json:"connector,omitempty"`
	// ConnectorChecksum detects modification of the snapshot outside the
	// supported workflow. Execution fails closed on mismatch.
	ConnectorChecksum string `json:"connectorChecksum,omitempty"`
	// PreviousConnector keeps the prior snapshot to support rollback.
	PreviousConnector *spec.Connector `json:"previousConnector,omitempty"`
	// Config holds values for the connector's configuration schema.
	Config map[string]any `json:"config,omitempty"`
	// Timeout and MaxRows tighten the capability limits for this connection.
	Timeout string `json:"timeout,omitempty"`
	MaxRows int    `json:"maxRows,omitempty"`
}

// Query is the saved dashboard target. It references the capability by its
// stable identifier and never contains credentials.
type Query struct {
	Operation  string         `json:"operation"`
	Parameters map[string]any `json:"parameters,omitempty"`
}

type instanceConfig struct {
	connector *spec.Connector
	conn      execution.Connection
	// err is a configuration problem reported on every request (fail closed).
	err error
}

func loadSettings(s backend.DataSourceInstanceSettings) instanceConfig {
	var st Settings
	if len(s.JSONData) > 0 {
		if err := json.Unmarshal(s.JSONData, &st); err != nil {
			return instanceConfig{err: fmt.Errorf("the data source settings are not valid JSON")}
		}
	}
	if st.Connector == nil {
		return instanceConfig{err: fmt.Errorf("no connector is configured; select or import a connector in the data source settings")}
	}
	c := spec.Clone(st.Connector)
	spec.Normalize(c)
	if diags := spec.Validate(c); diags.HasErrors() {
		return instanceConfig{err: diags.Err()}
	}
	if st.ConnectorChecksum != "" {
		sum, err := spec.Checksum(c)
		if err != nil || sum != st.ConnectorChecksum {
			return instanceConfig{err: fmt.Errorf("the connector snapshot does not match its checksum; re-select the connector version")}
		}
	}
	limits := execution.Limits{MaxRows: st.MaxRows}
	if st.Timeout != "" {
		d, err := time.ParseDuration(st.Timeout)
		if err != nil || d <= 0 {
			return instanceConfig{err: fmt.Errorf("invalid timeout %q", st.Timeout)}
		}
		limits.Timeout = d
	}
	secrets := make(map[string]string, len(c.Connection.Secrets))
	for _, sec := range c.Connection.Secrets {
		if v, ok := s.DecryptedSecureJSONData[sec.Name]; ok {
			secrets[sec.Name] = v
		}
	}
	config := st.Config
	if config == nil {
		config = map[string]any{}
	}
	return instanceConfig{
		connector: c,
		conn:      execution.Connection{Config: config, Secrets: secrets, Limits: limits},
	}
}
