# Requirements traceability

This maps the functional requirements (FR-001 to FR-179) to the implementation. The
requirements document provided for this project ends partway through §10, so
non-functional and security requirements are taken from the design document
(§17–25) and covered in [security.md](security.md), [operations.md](operations.md)
and [development.md](development.md).

Status: **Done**, **Partial** (the note says what is missing) or **Deferred**.

## Workspace (FR-001 – FR-010)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-001 | P0 | Done | App plugin, `src/pages/App.tsx` |
| FR-002 | P0 | Done | Pages: Connectors, Connections, Explore, Activity; editor tabs for discovery and testing |
| FR-003 | P0 | Done | Connector list with lifecycle badges (`StatusBadge.tsx`) |
| FR-004 | P1 | Done | Search and status filter (`ConnectorsList.tsx`) |
| FR-005 | P1 | Done | List sorted by last change, with "updated … by …" |
| FR-006 | P1 | Done | Connections page lists data sources with their connector and version |
| FR-007 | P1 | Done | Validation status in the connector list; **Check health** on the Connections page runs each data source's health check |
| FR-008 | P1 | Done | Empty state, and a dismissible getting-started checklist that follows progress (`GettingStarted.tsx`) |
| FR-009 | P1 | Done | Registry is partitioned by organization (namespace → org) |
| FR-010 | P2 | Partial | Connector search also matches capability names and tags and lists the matching operations; queries and data products are not indexed |

## Connector definitions (FR-011 – FR-030)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-011 | P0 | Done | **New connector → Blank** |
| FR-012 | P0 | Done | **New connector → From OpenAPI** |
| FR-013 | P0 | Done | `metadata.id`, `name`, `apiVersion` (`pkg/runtime/spec`) |
| FR-014 | P0 | Done | Descriptions on connector and capabilities |
| FR-015 | P0 | Done | `connection.configSchema`, Connection tab |
| FR-016 | P0 | Done | `connection.auth`, named secrets |
| FR-017 | P0 | Done | `capabilities[]` |
| FR-018 | P0 | Done | Editor tabs and Definition tab, optimistic revisions |
| FR-019 | P0 | Done | `POST /validate`, live diagnostics with JSON paths |
| FR-020 | P0 | Done | `GET /connectors/{id}/export?format=json` |
| FR-021 | P0 | Done | `POST /connectors/import` |
| FR-022 | P1 | Done | `format=yaml`, YAML in the Definition tab |
| FR-023 | P1 | Done | `POST /connectors/{id}/duplicate` |
| FR-024 | P1 | Done | `metadata.owner`, `tags`, `documentation` |
| FR-025 | P1 | Done | Lifecycle: draft → published → deprecated → archived |
| FR-026 | P1 | Done | Connectors with published versions cannot be deleted; archive instead |
| FR-027 – FR-029 | P2 | Deferred | |
| FR-030 | P3 | Deferred | |

## Discovery (FR-031 – FR-060)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-031, FR-032 | P0 | Done | Paste or upload JSON or YAML (`pkg/runtime/openapi`) |
| FR-033 | P0 | Done | OpenAPI 3.0/3.1 subset, documented in [connector-specification.md](connector-specification.md) |
| FR-034 – FR-040 | P0 | Done | Operations, methods, paths, parameters, types, defaults, enums, security schemes, response schemas, local `$ref` |
| FR-041 | P0 | Done | Diagnostics for unsupported operations and constructs |
| FR-042, FR-043 | P0 | Done | Operation selection → editable draft |
| FR-044 | P0 | Done | Non-`GET` operations excluded with a reason ([ADR 0005](adr/0005-read-only-execution.md)) |
| FR-045 | P0 | Done | Discovery never calls the API |
| FR-046 | P0 | Done | Errors, warnings and notes with locations |
| FR-047 | P1 | Done | Administrator-approved URL prefixes (`discovery_allowed_urls`), [ADR 0010](adr/0010-import-openapi-from-approved-urls.md) |
| FR-048, FR-049 | P1 | Done | `provenance` per capability: declared, inferred, adapter-defined, verified |
| FR-050 | P1 | Done | All discovered metadata is editable |
| FR-051 – FR-053 | P2 | Done | **Overview → API changes** rediscovers from the document URL or a file; `discovery.Compare` matches capabilities by ID, then endpoint, and rates changes as breaking, warning or info; new operations can be added disabled ([ADR 0012](adr/0012-explain-cache-providers-and-rediscovery.md)) |
| FR-054 | P1 | Done | `discovery.Provider` interface and registry (`pkg/runtime/discovery`); `GET /discovery/providers`, `POST /discovery/{provider}`; OpenAPI is the only provider |
| FR-055 – FR-059 | P2 | Deferred | |
| FR-060 | P3 | Deferred | |

## Capabilities (FR-061 – FR-080)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-061 – FR-071 | P0 | Done | Unique IDs, `protocol`, input and output contracts, names, enable/disable, required/optional, defaults, constraints, enums, `connection.*` bindings |
| FR-072 | P1 | Done | `context.timeRange.from/to` bindings with formats |
| FR-073 | P0 | Done | `policy.timeout`, `maxRows`, `maxPages`, capped by runtime maximums |
| FR-074 | P1 | Done | `presentation` per field: label, help text, placeholder, widget, group |
| FR-075 | P1 | Done | `type: resource` capabilities and `x-options` lookups |
| FR-077 | P1 | Done | `examples[]`: run from the Test tab, and a successful test can be saved as one |
| FR-078 | P1 | Done | `deprecated` with message and replacement |
| FR-076 | P2 | Done | `x-options.parameters` passes sibling parameter values to the lookup (team → service in the deployments example) |
| FR-079, FR-080 | P2 | Deferred | |

## Connections (FR-081 – FR-100)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-081 – FR-087 | P0 | Done | One data source instance per connection ([ADR 0001](adr/0001-single-app-plugin-with-nested-datasource.md)) |
| FR-088, FR-089 | P0 | Done | `CheckHealth`: path probe or capability, with categorized messages |
| FR-090 | P0 | Done | Checksummed snapshot ([ADR 0003](adr/0003-embedded-connector-snapshots.md)) |
| FR-091 | P0 | Done | Data source settings |
| FR-092 | P1 | Done | Secrets can be reset and replaced in the settings |
| FR-093, FR-094 | P1 | Done | Upgrade to a newer version; roll back to the previous snapshot |
| FR-095 | P1 | Deferred | Grafana has no disabled state for data sources; remove permissions instead |
| FR-096 | P1 | Done | Per–data source timeout, row and rate limits that only tighten |
| FR-097 | P1 | Partial | Network policy is per plugin (operator settings), not per connection |
| FR-098 | P1 | Done | Standard provisioning, `cmd/genprovisioning` |
| FR-099, FR-100 | P2 | Deferred | |

## Authentication (FR-101 – FR-115)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-101 – FR-103 | P0 | Done | `none`, `bearer`, `apiKey` (header, with optional prefix) |
| FR-104 | P1 | Done | `basic` |
| FR-105 | P1 | Done | API key header name, validated against forbidden headers |
| FR-108 | P0 | Done | Secrets referenced by name, stored in `secureJsonData` |
| FR-109 | P1 | Done | Each method is a provider behind the `Authenticator` interface (`pkg/runtime/execution/auth.go`) |
| FR-110 | P0 | Done | `authentication` and `authorization` error categories |
| FR-106, FR-107 | P1 | Done | `oauth2ClientCredentials` with cached tokens, early refresh and refresh after `401` ([ADR 0011](adr/0011-oauth2-retries-and-rate-limits.md)) |
| FR-111 – FR-115 | P2 | Deferred | |

## Generated editors (FR-116 – FR-149)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-116 – FR-124 | P0 | Done | `src/shared/SchemaForm.tsx` for configuration and parameters |
| FR-125, FR-126 | P1 | Done | Descriptions and `presentation` groups |
| FR-130 – FR-140 | P0 | Done | `src/datasource/components/QueryEditor.tsx`; queries store capability ID and parameters only |
| FR-141 – FR-144 | P1 | Done | Descriptions, time range, template variables, dynamic dropdowns |
| FR-148 | P1 | Done | Parameters unknown to a new capability are pruned with a notice |
| FR-149 | P1 | Done | Deprecation warning with replacement |
| FR-145 | P2 | Done | Dependent dropdowns reload when the parameters they depend on change (`lookupParameters`) |
| FR-146 | P2 | Done | Query editor **JSON** mode edits the operation and parameters, validated before they apply |
| FR-127 – FR-129, FR-147 | P2 | Deferred | |

## Runtime (FR-150 – FR-179)

| ID | Pri | Status | Where / notes |
| --- | --- | --- | --- |
| FR-150 – FR-167 | P0 | Done | `pkg/runtime/execution`: resolution, validation, defaults, secrets, request building, HTTPS `GET`, escaped paths, query serialization, approved headers, deadlines, cancellation, size and row limits, error classification |
| FR-168, FR-169 | P1 | Done | Independent targets, at most 4 in parallel |
| FR-170 | P1 | Done | Shared transport per executor |
| FR-171 | P1 | Done | Transient failures retried with jittered backoff or `Retry-After`, within the deadline; `policy.retry` |
| FR-172 | P1 | Done | `429` honors `Retry-After`; `connection.rateLimit` and per–data source token buckets |
| FR-173 | P1 | Done | Page, offset and cursor pagination with bounds |
| FR-175 | P1 | Done | Protocol adapters (`execution/protocol.go`) provide execute and explain per protocol; `http` is the only adapter |
| FR-176 | P1 | Done | Execution and its plan are deterministic for a given definition, input and time range |
| FR-177 | P2 | Done | `policy.cacheTTL` (at most 5m): results cached per data source, keyed by connector version, capability, parameters, settings and a hash of the secrets; previews are never cached |
| FR-178 | P2 | Done | Truncated results carry `truncated` in frame metadata and a notice |
| FR-179 | P2 | Done | `Executor.Explain`, `POST /connectors/{id}/explain`, **Test → Explain**: request, redacted headers, limits and network policy verdict, without secrets or sending anything |
| FR-174 | P2 | Deferred | Read-only `POST` would break the `GET`-only invariant ([ADR 0005](adr/0005-read-only-execution.md)) |

## Deferred, in summary

* Protocols other than HTTP and discovery providers other than OpenAPI (GraphQL, MCP, SQL,
  Prometheus): the provider and adapter interfaces exist, with one implementation each.
* Per-connection network policies (FR-097): the policy stays operator-controlled.
* A registry that supports several active Grafana instances
  ([ADR 0004](adr/0004-file-registry.md)).
* Search across saved queries and data products (FR-010), and the other P2 and P3 items marked Deferred.
