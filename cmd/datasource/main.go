// Command datasource is the backend of the generic Data Studio data source.
package main

import (
	"os"

	"github.com/grafana/grafana-plugin-sdk-go/backend/datasource"
	"github.com/prometheus/client_golang/prometheus"

	studiods "github.com/yesoreyeram/grafana-data-platform/pkg/datasource"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/observability"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
)

func main() {
	logger := observability.NewLogger(os.Stderr, "datastudio-datasource")
	network := policy.FromEnv()
	logger.Info("starting", "allowHttp", network.AllowHTTP, "allowPrivate", network.AllowPrivate, "privateHosts", network.PrivateHosts)
	deps := studiods.Dependencies{
		Network: network,
		Logger:  logger,
		Metrics: observability.NewMetrics(prometheus.DefaultRegisterer),
	}
	if err := datasource.Manage(studiods.PluginID, studiods.NewFactory(deps), datasource.ManageOpts{}); err != nil {
		logger.Error("plugin exited", "error", err)
		os.Exit(1)
	}
}
