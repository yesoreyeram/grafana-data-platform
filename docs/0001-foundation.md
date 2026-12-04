# ADR 0001 · Package the foundation as a Grafana app with a nested datasource

**Status** Accepted for PR 1 of issue #4. See the [prototype architecture](prototype/README.md) for the separate browser-local product workflow.

The app and datasource ship in one plugin directory while keeping separate manifests and entrypoints. Grafana loads each frontend module as AMD and supplies shared React and Grafana dependencies. The nested manifest names a Linux executable stored next to its JavaScript module. The app provides a link to a standard Grafana dashboard. The datasource frontend uses `DataSourceWithBackend`, and Grafana routes the request to the datasource Go process through the official plugin SDK. The Go process returns typed fields through the SDK DataFrame API. The plugins share no application state.

Use the layout described by [Grafana's nested plugin guide](https://grafana.com/developers/plugin-tools/how-to-guides/app-plugins/work-with-nested-plugins). The small webpack config follows the AMD loading and manifest layout in create-plugin 10.1.0. It builds two static entrypoints with no dynamic chunks.

## Request boundary

An administrator explicitly approves one read operation by setting `approved_url` and `approved_ip` in the server-owned `[plugin.yesoreyeram-datastudio-datasource]` section of Grafana configuration. Grafana forwards those settings to this plugin process. The URL includes the exact path. Dashboard editors control only field selection. The client performs GET with direct dialing, checks all IPv4 answers against the pinned address when opening a connection, and connects to the checked address. Metadata addresses and redirects are refused. Standard TLS hostname and certificate verification apply to HTTPS. The Compose environment gives the mock a private pinned address. It's the only service on that endpoint and has no published port.

Each query request is capped at eight targets and 4 KiB of query input per target. The HTTP client allows four concurrent calls per plugin process, five seconds per call, 16 KiB of response headers and 256 KiB of decoded body. Rows are flat objects with up to 64 fields, no duplicate keys and at most 500 rows. A selected column must contain strings and the other must contain numbers. Errors returned to Grafana omit addresses, raw bodies and upstream error details.

A datasource query can retrieve both selected fields from any row at the approved endpoint. Provision only endpoints whose scalar data is appropriate for everyone with query access to that datasource. Development provisioning creates the datasource and dashboard using Grafana's standard configuration. The health check reports whether the backend has a structurally valid destination policy. It does not contact the endpoint.

## Open decisions for later PRs

Connector schemas, imports, generated editors, credential storage, versioned snapshots, per-connection approval and production distribution are outside this foundation. The local mock needs no credentials. The environment-based policy has one endpoint shared by datasource instances, so a later multi-tenant release needs policies bound to each approved connection. The dev setup permits unsigned loading. Releasing a signed nested bundle requires separate validation.
