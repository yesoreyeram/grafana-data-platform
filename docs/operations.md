# Operations

## Installation

1. Build with `make build` (host platform) or `make build-backend-all` and `pnpm run
   build` (all platforms), or take the `yesoreyeram-datastudio-app` artifact from CI.
2. Copy `dist/` to `<grafana plugins dir>/yesoreyeram-datastudio-app/`. The nested data
   source lives in `datasource/` inside it and must stay there.
3. Allow both plugin IDs while the plugin is unsigned:
   `allow_loading_unsigned_plugins = yesoreyeram-datastudio-app,yesoreyeram-datastudio-datasource`.
4. Restart Grafana. The app is enabled automatically (`autoEnabled`). Provisioning can
   also enable it (see `deploy/provisioning/plugins/datastudio.yaml`).

Requires Grafana 13.0 or later.

## Configuration

Settings in a `[plugin.<id>]` section reach that plugin as `GF_PLUGIN_<KEY>`.

| Setting | Plugin | Default | Purpose |
| --- | --- | --- | --- |
| `registry_path` | app | *(memory)* | Directory for the connector registry (one JSON file per organization). Without it, drafts and versions are lost on restart and a warning is logged. |
| `allow_http` | both | `false` | Allow `http://` APIs. |
| `allow_private_networks` | both | `false` | Allow every private, loopback and link-local address. |
| `allowed_private_hosts` | both | *(empty)* | Comma-separated `host`, `host:port` or `*.suffix` entries that may resolve to private addresses. |
| `discovery_allowed_urls` | app | *(empty: off)* | Comma-separated URL prefixes from which OpenAPI documents may be imported, for example `https://specs.example.com/apis/`. A prefix ending in `/` covers everything below it; any other entry matches one URL exactly. The network policy still applies. |
| `log_level` | both | `info` | `debug` adds detail to plugin logs, including retries. |

The app runs **previews** and the data source runs **queries**, so configure the network
settings for both. See [security.md](security.md).

### Registry storage

The registry is a single-writer JSON store with atomic file replacement. It suits a single
Grafana instance or an active/passive pair on shared storage. In high-availability setups
with several active Grafana instances, edits made on one instance aren't seen by the
others until they restart, and concurrent writes are unsafe. Use one authoring instance.
Data sources keep working everywhere because they embed their connector snapshot. A
database-backed registry is tracked in [ADR 0004](adr/0004-file-registry.md).

Back up `registry_path` together with the Grafana database.

### Provisioning data sources

Data sources can be provisioned like any other. `jsonData.connector` holds the definition,
`jsonData.connectorChecksum` its checksum (optional; when present it is verified),
`jsonData.config` the connection settings, and `secureJsonData` the secrets keyed by name.
`go run ./cmd/genprovisioning` shows how to generate this from connector files; the
output used by the demo is in `deploy/provisioning/datasources/datastudio.yaml`.

## Observability

### Metrics

Both backends expose Prometheus metrics through Grafana's plugin metrics endpoint
(`/api/plugins/<id>/metrics`, or Grafana's own `/metrics` when plugin metrics scraping is
configured).

| Metric | Type | Labels |
| --- | --- | --- |
| `studio_query_executions_total` | counter | `outcome` (`success` or an error category) |
| `studio_query_duration_seconds` | histogram | `outcome` |
| `studio_query_errors_total` | counter | `category` (see the error categories) |
| `studio_upstream_requests_total` | counter | `status_class` (`2xx`, `4xx`, …) |
| `studio_upstream_request_duration_seconds` | histogram | – |
| `studio_response_bytes` | histogram | – |
| `studio_rows_returned` | histogram | – |
| `studio_policy_denials_total` | counter | `kind` (`network`, `validation`) |
| `studio_execution_limit_exceeded_total` | counter | `limit` (`rows`, `requests`, `response_bytes`, `total_response_bytes`, `rate`) |
| `studio_active_executions` | gauge | – |
| `studio_discovery_duration_seconds` | histogram | – |

Labels are bounded: connector IDs, URLs and parameters are never labels.

### Traces

When Grafana tracing is enabled, the SDK propagates context to the plugins and the
runtime emits spans `studio.oauth2_token`, `studio.execute` (`studio.connector`, `studio.connector_version`,
`studio.capability`, `studio.execution_id`, `studio.error_category` on failure),
`studio.validate_input` and `studio.http_request` (host, status). URLs with query strings
and parameter values are not recorded.

### Logs

Plugins log JSON in the format Grafana's plugin host parses, so entries appear in
Grafana's log with their level and fields, for example:

```
logger=plugin.yesoreyeram-datastudio-datasource level=info msg="capability executed"
  connector=order-management connectorVersion=1.0.0 capability=listOrders
  executionId=exec-d6c91fb8f51392f6 rows=100 requests=1 responseBytes=19102 durationMs=2
```

Failures are logged at `warn` with `category`. Audit lines (`msg=audit`) record
`action`, `org`, `actor`, `connector` and `version` for every change. Secrets, parameter
values and response bodies are never logged. The `executionId` also appears in the editor's
**Test → Request** view, which helps correlate a test run with the logs.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `network_policy: destination … is a private or loopback address` | The API resolves to a private address. Add it to `allowed_private_hosts` for both plugins. |
| `network_policy: … plain HTTP` | Use HTTPS, or set `allow_http = true` (not recommended outside development). |
| Data source says *the connector snapshot does not match its checksum* | `jsonData.connector` was modified outside Data Studio. Select the version again in the data source settings. |
| Drafts disappear after a restart | `registry_path` is not set for the app. |
| *Save & test* passes but queries fail with `authentication` | The health check is a path probe that does not need credentials. Use a capability health check. |
| `rate_limit` errors with *the connection's rate limit … does not allow another request* | Too many queries for the configured `requestsPerSecond`. Raise it (up to the connector's limit), or reduce panel refreshes. |
| `authentication` errors mentioning *the token endpoint* | The OAuth client ID or secret is wrong, or the token URL is. The message includes the OAuth error code (for example `invalid_client`) when the server returns one. |
| Panels show *results were served from the cache* and stale data | The capability sets `policy.cacheTTL`. Results are reused for that long per data source; lower or remove it. Each Grafana instance has its own in-memory cache, and restarting the plugin clears it. |
| *importing from a URL is not enabled* | Set `discovery_allowed_urls` for the app. |
| `resource_limit` errors | The API returned more than the size, row or request limits. Add filters or pagination size parameters, or raise the capability limits up to the maximums. |
| Grafana shows *Plugin is unsigned* and does not load it | Add both IDs to `allow_loading_unsigned_plugins`. |
