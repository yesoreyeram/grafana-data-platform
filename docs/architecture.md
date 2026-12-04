# Architecture

Data Studio is a single Grafana **app plugin** with a Go backend. It bundles a nested,
generic **backend data source** and builds its user interface with **Grafana Scenes**.
One shared runtime library (`pkg/runtime`) executes every connector, in the authoring
preview and in production queries alike. No connector-specific code exists.

```mermaid
flowchart TB
  subgraph Browser
    UI["App pages (Scenes)<br/>Connectors · New · Editor · Connections · Explore · Activity"]
    DSUI["Data source UI<br/>generated config + query editors"]
  end

  subgraph Grafana["Grafana server"]
    API["Plugin resource API<br/>/api/plugins/…/resources"]
    DSAPI["Data source APIs<br/>/api/ds/query · /api/datasources"]
    SQL[("Grafana database<br/>jsonData + encrypted secureJsonData")]
  end

  subgraph AppProc["gpx_datastudio_app (Go)"]
    Routes["HTTP routes + role guard"]
    Disc["OpenAPI discovery"]
    Reg[("Connector registry<br/>JSON file per org")]
    RT1["Runtime: executor"]
  end

  subgraph DSProc["gpx_datastudio_datasource (Go)"]
    QD["QueryData · CheckHealth · CallResource(options)"]
    RT2["Runtime: executor"]
  end

  API["Upstream HTTP APIs"]

  UI -->|fetch| API --> Routes
  Routes --> Disc
  Routes --> Reg
  Routes -->|preview| RT1
  DSUI --> DSAPI --> QD
  DSAPI --- SQL
  QD --> RT2
  RT1 -->|policy-checked GET| Upstream["Upstream HTTP APIs"]
  RT2 -->|policy-checked GET| Upstream
  UI -->|create data source as the user| DSAPI
```

## Components

| Component | Location | Responsibility |
| --- | --- | --- |
| Connector specification | `pkg/runtime/spec` | Types, JSON/YAML codec (strict: unknown fields, aliases and merge keys are rejected), normalization, validation, canonical checksum |
| Schema subset | `pkg/runtime/jsonschema` | The restricted JSON Schema used for settings and parameters: checking, coercion, defaults, validation |
| JSONPath subset | `pkg/runtime/jsonpath` | `$`, `.name`, `['name']`, `[n]`, `[*]`, the only expression language for response mapping |
| Network policy | `pkg/runtime/policy` | Scheme, host and address rules, enforced again at dial time (DNS rebinding safe) |
| Executor | `pkg/runtime/execution` | Dispatches to a protocol adapter (`http`), explains executions without sending them, caches results per data source when a capability sets `cacheTTL`, validates input, resolves bindings, builds requests, authenticates through providers (including OAuth 2.0 token caching), applies rate limits, retries transient failures, paginates, reads bounded responses, extracts and converts fields, classifies errors, emits metrics and spans |
| Discovery | `pkg/runtime/discovery`, `pkg/runtime/openapi` | Provider interface and registry, and comparison of a connector with a rediscovered draft (breaking, warning, info). The OpenAPI provider converts OpenAPI 3.x into a draft connector with diagnostics and never fetches remote references |
| Registry | `pkg/runtime/registry` | Org-scoped drafts, immutable versions, lifecycle, optimistic concurrency, audit events |
| App backend | `pkg/app` | Resource API, role checks, audit logging, preview with transient secrets, OpenAPI download from approved URLs |
| Data source backend | `pkg/datasource` | Loads the pinned snapshot (fail closed on checksum mismatch), runs queries in parallel (max 4), health checks, lookup options |
| App UI | `src/pages` | SceneApp with drilldowns; management screens are React bodies in Scene pages; Explore is a full scene |
| Data source UI | `src/datasource` | Config editor (version picker, import, upgrade, rollback), generated query editor, variable support |
| Shared UI | `src/shared` | Schema-driven form, validation mirror, API types, diagnostics |

## Lifecycle of a connector

```mermaid
stateDiagram-v2
  [*] --> draft: create / import / discover
  draft --> validated: definition has no errors
  validated --> draft: edit introduces errors
  validated --> published: publish x.y.z (Admin)
  published --> published: publish a higher version
  published --> deprecated: deprecate (Admin)
  deprecated --> archived: archive
  published --> archived: archive
  deprecated --> published: restore
  archived --> published: restore
  draft --> [*]: delete (never published)
```

* Drafts are edited with optimistic concurrency: every save carries the revision it was
  based on, and a stale revision is a `409 Conflict`.
* Publishing stores the normalized definition with a `sha256` checksum over its canonical
  JSON. Versions are immutable and must increase. Republishing an identical version is
  idempotent; republishing it with different content is refused.
* Published connectors cannot be deleted, only deprecated or archived, because data
  sources may depend on them.

## Query path

```mermaid
sequenceDiagram
  participant P as Panel
  participant G as Grafana
  participant D as Data source backend
  participant R as Runtime
  participant U as Upstream API
  P->>G: /api/ds/query {operation, parameters}
  G->>D: QueryData (decrypted secrets in instance settings)
  D->>D: load snapshot, verify checksum (fail closed)
  D->>R: Execute(capability, parameters, time range)
  R->>R: validate input against inputSchema
  R->>R: resolve bindings (input.*, connection.*, context.timeRange.*)
  R->>R: check URL against network policy
  opt policy.cacheTTL set and an identical result is cached
    R-->>D: cached columns (stats.cached)
  end
  opt OAuth 2.0 and no valid cached token
    R->>U: POST token endpoint (client credentials)
    U-->>R: access token (cached until shortly before expiry)
  end
  loop each page (bounded by maxPages, maxRequests)
    R->>R: wait for the connection's rate limit
    R->>U: GET with auth header, timeout, size limit
    U-->>R: JSON (transient failures retried within the deadline)
    R->>R: extract records (JSONPath), convert typed fields
  end
  R-->>D: columns, stats, notices
  D-->>G: data frame (sorted by time for time series)
```

The same `Execute` call backs the editor's **Test** tab (with the unsaved definition and
transient secrets), lookups for dynamic dropdowns, and health checks. Behavior in the
editor therefore matches dashboards exactly. Previews and health checks bypass the cache.
`Explain` runs the same preparation and stops before the first request.

## Persistence

| What | Where | Why |
| --- | --- | --- |
| Drafts, versions, audit events | App plugin registry: one JSON file per organization under `registry_path`, written atomically (temp file + rename) | Connector authoring is an app concern; no Grafana database schema changes are needed |
| A data source's connector | The data source's `jsonData`: the pinned snapshot, its checksum and the previous snapshot for rollback | Dashboards keep working when the registry changes or is unavailable; provisioning and export work with standard Grafana mechanisms |
| Secrets | The data source's `secureJsonData`, keyed by the connector's secret names | Encrypted by Grafana and never returned to the browser |
| Test inputs | Browser memory only | Secrets entered for a test are sent with that request and discarded |

See [ADR 0003](adr/0003-embedded-connector-snapshots.md) and
[ADR 0004](adr/0004-file-registry.md).

## Packaging

`dist/` contains the app (`module.js`, `plugin.json`, `gpx_datastudio_app_<os>_<arch>`)
and the nested data source in `dist/datasource/` (`module.js`, `plugin.json`,
`gpx_datastudio_datasource_<os>_<arch>`). Grafana discovers the nested plugin from the
app's `includes` and starts both backends. This was verified on Grafana 13.3.2. See
[ADR 0001](adr/0001-single-app-plugin-with-nested-datasource.md).

## Frontend structure

```mermaid
flowchart LR
  App["SceneApp"] --> C["connectors/*"]
  C --> L["ConnectorsList"]
  C -->|drilldown new| N["NewConnector<br/>OpenAPI · import · blank"]
  C -->|drilldown :id| E["ConnectorDetail<br/>Overview · Connection · Capabilities<br/>Test · Definition · Publish"]
  App --> CN["connections"] --> CP["ConnectionsPage"]
  App --> X["explore"] --> XS["EmbeddedScene<br/>DataSourceVariable · SceneTimePicker<br/>SceneQueryRunner · VizPanel"]
  App --> A["activity"] --> AP["ActivityPage"]
```

The connector editor keeps a working copy, validates it on the server as it changes
(debounced), and saves explicitly. The page title follows the saved connector name.
