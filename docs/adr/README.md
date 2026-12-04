# Architecture decision records

Each record states the context, the decision and its consequences. Records are
immutable once accepted; a later record supersedes an earlier one.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-single-app-plugin-with-nested-datasource.md) | One app plugin that bundles a generic backend data source | Accepted |
| [0002](0002-scenes-and-grafana-ui.md) | Scenes pages and `@grafana/ui`, no Tailwind or shadcn | Accepted |
| [0003](0003-embedded-connector-snapshots.md) | Data sources embed checksummed connector snapshots | Accepted |
| [0004](0004-file-registry.md) | File-based connector registry in the app plugin | Accepted |
| [0005](0005-read-only-execution.md) | Execution is read-only (`GET` only) | Accepted |
| [0006](0006-restricted-schema-and-jsonpath-subsets.md) | Restricted JSON Schema and JSONPath subsets | Accepted |
| [0007](0007-dial-time-network-policy.md) | Network policy enforced at dial time | Accepted |
| [0008](0008-server-authoritative-validation-and-transient-secrets.md) | The Go runtime validates; test secrets are transient | Accepted |
| [0009](0009-no-remote-openapi-fetch.md) | OpenAPI documents are pasted or uploaded, not fetched | Superseded by 0010 |
| [0010](0010-import-openapi-from-approved-urls.md) | Import OpenAPI documents from administrator-approved URL prefixes | Accepted |
| [0011](0011-oauth2-retries-and-rate-limits.md) | OAuth 2.0 client credentials, bounded retries and client-side rate limits | Accepted |
| [0012](0012-explain-cache-providers-and-rediscovery.md) | Explain plans, result caching, discovery providers and rediscovery | Accepted |

Use [template.md](template.md) for new records.
