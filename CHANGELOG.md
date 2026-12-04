# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

* Data Studio app plugin (`yesoreyeram-datastudio-app`) with Scenes pages: Connectors,
  connector editor (Overview, Connection, Capabilities, Definition, Test, Publish),
  Connections, Explore and Activity.
* Nested generic backend data source (`yesoreyeram-datastudio-datasource`) with generated
  configuration and query editors, template variables, dynamic dropdowns, version
  upgrade and rollback.
* Declarative connector format `studio.grafana.io/v1alpha1` with a JSON Schema for editors.
* OpenAPI 3.x discovery from pasted or uploaded JSON and YAML documents.
* Read-only HTTP runtime: bearer, API key and Basic authentication, page, offset and
  cursor pagination, time-range bindings, typed fields, limits and categorized errors.
* Dial-time network policy against SSRF, configurable per plugin.
* Immutable, checksummed connector versions embedded in data sources.
* File-based registry with audit events.
* Prometheus metrics, OpenTelemetry spans and structured logs.
* Demo environment: Grafana 13.3.2, mock APIs, provisioned data sources and dashboard.
* Documentation, ADRs and requirements traceability.
* OAuth 2.0 client credentials authentication with cached tokens, early refresh and
  refresh after `401`; OpenAPI discovery maps client credentials flows.
* Retries of connection errors and HTTP 429, 502, 503 and 504 with jittered backoff or
  `Retry-After`, within the execution deadline (`policy.retry`).
* Client-side rate limits per connection (`connection.rateLimit`), which data sources can
  lower.
* Import of OpenAPI documents from administrator-approved URL prefixes
  (`discovery_allowed_urls`).
* Capability examples on the Test tab, and saving a test run as an example.
* Health checks for all data sources from the Connections page.
* Explain plans (**Test → Explain**, `POST /connectors/{id}/explain`): the request, redacted
  headers, limits and network policy verdict, without secrets or sending anything.
* Result caching per data source with `policy.cacheTTL` (at most 5 minutes).
* Discovery providers (`pkg/runtime/discovery`, `GET /discovery/providers`) and protocol
  adapters in the runtime.
* Rediscovery (**Overview → API changes**): compare a connector with a newer API document,
  see breaking changes and add new operations disabled.
* Dependent dropdowns: `x-options.parameters` passes sibling parameter values to lookups.
* A JSON mode in the query editor for editing the operation and parameters directly.
* A getting-started checklist on the Connectors page, and search that matches operation
  names and tags.

### Changed

* `POST /discovery/openapi` is now `POST /discovery/{provider}`; the old path still works
  because `openapi` is a provider name.
