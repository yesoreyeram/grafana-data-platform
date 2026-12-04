# 0012. Explain plans, result caching, discovery providers and rediscovery

* Status: Accepted
* Date: 2026-12-04

## Context

Connector authors need to see what an execution will send before it reaches an API,
including when they do not have the credentials (FR-176, FR-179). Dashboards repeat the
same queries on every refresh and for every viewer (FR-177). APIs change after a
connector was generated from them, and authors need to know whether the change breaks
saved queries (FR-051 – FR-053). Discovery and execution must be able to support more
than OpenAPI and HTTP without changing their callers (FR-054, FR-175).

## Decision

**Protocol adapters.** Each `execution.protocol` maps to an adapter with two functions:
execute and explain (`pkg/runtime/execution/protocol.go`). `http` is the only adapter. A
test keeps the adapter map and `spec.Protocols` in sync, so a protocol cannot be
accepted by validation without a runtime.

**Explain.** `Executor.Explain` runs the same preparation as an execution (resolution,
validation, defaults, bindings, URL building and limits) and stops before sending
anything:

* Secrets are not required. Credential headers are shown as `[credential]`, and
  authentication is summarized by type, token URL, scopes and secret names.
* A URL that the network policy would refuse is reported in the plan, not as an error,
  so authors can see why. Addresses are still checked again at dial time.
* Plans are deterministic for the same definition, settings, parameters and time range.

It is exposed as `POST /connectors/{id}/explain` (Editor) and **Test → Explain**.

**Result caching.** A capability may set `policy.cacheTTL` (at most 5 minutes):

* Only data source queries are cached. Previews, health checks and executions without
  a connection ID are not.
* The key is a hash of the connection ID, the connector ID and version, the capability,
  the parameters, the connection settings, the limits and the secret values. The time
  range is part of the key only when a binding reads `context.*`. Different
  credentials or settings never share an entry.
* The cache is in memory per plugin process, bounded to 512 entries and 50,000 rows in
  total, and returns copies. A cached result says so in its stats and notices.

**Discovery providers.** Providers implement `discovery.Provider` (name, title,
discover) and are registered in `pkg/runtime/discovery`. The API lists them with
`GET /discovery/providers` and runs one with `POST /discovery/{provider}`. OpenAPI is the
only provider.

**Rediscovery.** `POST /connectors/{id}/rediscover` runs the connector's provider on a new
document (pasted, uploaded or from an approved URL) and compares the result with the
draft using `discovery.Compare`:

* Capabilities are matched by ID, then by method and path, so a renamed operation is
  reported as moved, not removed and added. Capabilities created by hand are ignored.
* Removed operations, removed or retyped parameters, newly required parameters and
  retyped fields are **breaking**. Narrowed enums, changed endpoints and extraction, and
  removed fields are **warnings**. Additions are **info**.
* Nothing is applied automatically. The UI can add new operations to the draft,
  disabled, for review.

## Consequences

* Authors can debug requests without credentials and without load on the API.
* Cached results can be up to `cacheTTL` old. Caching is opt-in per capability, capped,
  and scoped so that it never crosses data sources or credentials. Each Grafana instance
  has its own cache.
* Breaking API changes surface before a version is published, and published versions stay
  immutable, so existing data sources are not affected until they upgrade.
* A new protocol or discovery source is an adapter or provider plus spec validation,
  without changes to the app, the data source or the UI shell.
