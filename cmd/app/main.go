// Command app is the backend of the Data Studio app plugin.
package main

import (
	"os"

	"github.com/grafana/grafana-plugin-sdk-go/backend/app"
	"github.com/prometheus/client_golang/prometheus"

	studioapp "github.com/yesoreyeram/grafana-data-platform/pkg/app"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/observability"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/registry"
)

// EnvRegistryPath configures durable registry storage ([plugin.<id>] registry_path).
const EnvRegistryPath = "GF_PLUGIN_REGISTRY_PATH"

func main() {
	logger := observability.NewLogger(os.Stderr, "datastudio-app")
	store, err := registry.New(os.Getenv(EnvRegistryPath))
	if err != nil {
		logger.Error("could not open the connector registry", "error", err)
		os.Exit(1)
	}
	if os.Getenv(EnvRegistryPath) == "" {
		logger.Warn("connector registry is in memory only; set registry_path in [plugin." + studioapp.PluginID + "] for durable drafts")
	}
	network := policy.FromEnv()
	logger.Info("starting", "allowHttp", network.AllowHTTP, "allowPrivate", network.AllowPrivate, "privateHosts", network.PrivateHosts)
	discoveryURLs, err := studioapp.URLAllowlistFromEnv()
	if err != nil {
		logger.Warn("discovery URL allowlist", "error", err)
	}
	deps := studioapp.Dependencies{
		Registry:      store,
		Network:       network,
		Logger:        logger,
		Metrics:       observability.NewMetrics(prometheus.DefaultRegisterer),
		DiscoveryURLs: discoveryURLs,
	}
	if err := app.Manage(studioapp.PluginID, studioapp.NewFactory(deps), app.ManageOpts{}); err != nil {
		logger.Error("plugin exited", "error", err)
		os.Exit(1)
	}
}
