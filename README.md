# Grafana Data Studio

Data Studio turns an HTTP API into a Grafana data source **without writing plugin code**.
Import an OpenAPI document (or start blank), review the generated connector, test it
with live data, publish an immutable version and create data sources that pin it.
Dashboards then use a generated query editor: operations and their parameters come from
the connector, so authors never deal with URLs, headers or JSONPath.

It ships as **one installable app plugin** (`yesoreyeram-datastudio-app`) with a Go
backend, a nested generic backend data source (`yesoreyeram-datastudio-datasource`) and
a [Grafana Scenes](https://grafana.com/developers/scenes) user interface.

```mermaid
flowchart LR
  A[OpenAPI document<br/>or blank connector] -->|discover| B[Draft connector]
  B -->|edit + validate| B
  B -->|test with live data| C{Ready?}
  C -->|publish| D[Immutable version<br/>v1.0.0, sha256]
  D -->|create data source| E[Data source<br/>pins the snapshot]
  E --> F[Dashboards, Explore,<br/>alerting, variables]
```

## What you get

| Area | Capabilities |
| --- | --- |
| Discovery | OpenAPI 3.0/3.1 (JSON or YAML, pasted, uploaded or imported from administrator-approved URLs), bounded local `$ref` resolution, operation selection with reasons for anything unsupported, auth scheme mapping, inferred output fields, pagination hints, conventional health endpoint detection, and rediscovery that flags breaking API changes |
| Authoring | Connector editor for metadata, connection settings, authentication (bearer, API key, Basic, OAuth 2.0 client credentials) and secrets, rate limits, health check, capabilities (parameters, path/query/header bindings, pagination, result mapping, limits, retries, caching, examples, dependent dropdowns) and the raw definition in YAML or JSON |
| Testing | Run any capability against the real API with the unsaved working copy and secrets that are used once and never stored. See rows, a chart, typed fields, request count, retries, bytes and per-phase timings. Save a run as an example. **Explain** shows the planned request without sending it or needing secrets |
| Lifecycle | Draft → validated → published (immutable, semantic versions, checksum) → deprecated / archived, with optimistic concurrency, duplicate, export/import and an audit trail |
| Data sources | Generated configuration and query editors, version pinning with upgrade and rollback, template variables, dynamic and dependent dropdowns from lookup capabilities, a JSON query view, opt-in result caching, alerting support, health checks (also from the Connections page), retries of transient failures and client-side rate limits |
| Safety | Read-only `GET` execution only; SSRF-safe network policy enforced at dial time; secrets never reach the browser, the definition, logs or expressions; strict size, row, request and time limits |
| Operations | Prometheus metrics (`studio_*`), OpenTelemetry spans (`studio.*`), structured JSON logs, org-scoped registry storage |

Screens: **Connectors** (list and onboarding), **New connector** (OpenAPI / import /
blank), the **connector editor** (Overview, Connection, Capabilities, Test, Definition,
Publish), **Connections** (data sources using connectors, with upgrade hints and health checks),
**Explore** (a Scenes page with data source variable, time picker and visualization) and
**Activity** (audit log).

## Quick start

Requirements: Docker, Go 1.27, Node 24 and pnpm 10 (`mise install` sets these up from
[`.mise.toml`](.mise.toml)).

```bash
pnpm install
make up            # builds the plugin and the demo APIs, starts Grafana 13.3.2
open http://localhost:3000/a/yesoreyeram-datastudio-app
```

The development Grafana signs you in as an anonymous **Admin**. Two demo data sources and
a **Data Studio demo** dashboard are provisioned from the examples. To try the full flow
yourself, follow [docs/demo.md](docs/demo.md): create a connector from the *Order
Management* example, test it with the token `orders-demo-token`, publish it, create a data
source and explore it.

```bash
make test          # Go (race detector) and frontend unit tests
make e2e           # Playwright end-to-end tests against `make up`
make lint          # gofmt, golangci-lint, ESLint, Prettier, TypeScript
make down          # stop and remove the environment
```

## Installing in your Grafana

Build with `make build` (or `make build-backend-all` for every platform) and copy `dist/`
to `<plugins>/yesoreyeram-datastudio-app`. The plugin is unsigned until it is published,
so allow it explicitly:

```ini
[plugins]
allow_loading_unsigned_plugins = yesoreyeram-datastudio-app,yesoreyeram-datastudio-datasource

[plugin.yesoreyeram-datastudio-app]
# Durable storage for connector drafts and versions (defaults to memory only).
registry_path = /var/lib/grafana/datastudio
```

Network access is denied to private and loopback addresses and to plain HTTP by default.
See [docs/operations.md](docs/operations.md) for every setting and
[docs/security.md](docs/security.md) for the threat model.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Components, request flows, persistence, packaging |
| [docs/connector-specification.md](docs/connector-specification.md) | The connector format (`studio.grafana.io/v1alpha1`) with examples |
| [docs/security.md](docs/security.md) | Threat model, network policy, secrets, limits |
| [docs/operations.md](docs/operations.md) | Configuration, metrics, tracing, logs, troubleshooting |
| [docs/development.md](docs/development.md) | Repository layout, workflows, testing strategy |
| [docs/demo.md](docs/demo.md) | A scripted walkthrough of the whole lifecycle |
| [docs/adr](docs/adr) | Architecture decision records |
| [docs/requirements-traceability.md](docs/requirements-traceability.md) | Requirements in scope, where they are met, and what is deferred |
| [schemas/connector.schema.json](schemas/connector.schema.json) | JSON Schema for editor support |
| [AGENTS.md](AGENTS.md) | Guidance for coding agents working in this repository |

## Project status

This covers the P0 and P1 requirements from the design (per-connection network policy
stays operator-controlled by design) and several P2 ones: rediscovery, explain plans,
caching, dependent dropdowns and the raw query view. Not yet included: GraphQL and other
protocols, interactive OAuth flows, write operations (by design), and multi-instance
registry storage. See
[docs/requirements-traceability.md](docs/requirements-traceability.md).

## License

Apache License 2.0.
