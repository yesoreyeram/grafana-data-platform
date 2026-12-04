# Development

## Toolchain

Versions are pinned in [`.mise.toml`](../.mise.toml): Go 1.27.4, Node 24, pnpm 10.28 and
golangci-lint 2.15. Run `mise install`, then `pnpm install`.

## Repository layout

```
cmd/
  app/              app plugin backend entry point
  datasource/       data source backend entry point
  mockapi/          deterministic demo APIs (orders :8081, deployments :8082)
  genprovisioning/  generates demo data source provisioning from examples
pkg/
  runtime/          shared, connector-agnostic runtime
    spec/ jsonschema/ jsonpath/ policy/ execution/ openapi/ registry/ observability/
  app/              app resource API (routes, roles, audit, preview)
  datasource/       data source backend (queries, health, lookups, frames)
  mockapi/          demo API handlers and data
examples/           example OpenAPI documents and connectors (embedded in the app)
schemas/            JSON Schema for connector definitions
src/
  plugin.json  module.tsx  constants.ts
  pages/            Scenes app pages (connectors, detail editor tabs, explore, …)
  datasource/       nested data source: plugin.json, module, editors, variables
  shared/           schema-driven form, validation, types, helpers
  api/              typed client for the app and Grafana APIs
tests/              Playwright end-to-end tests
deploy/             docker compose, grafana.ini, provisioning
docs/               documentation and ADRs
```

## Everyday commands

| Command | What it does |
| --- | --- |
| `make up` / `make down` | Build everything and start Grafana 13.3.2 with the demo APIs, or stop and remove it |
| `pnpm run dev` | Rebuild the frontend on change (reload the browser) |
| `make build-backend && docker compose -f deploy/docker-compose.yaml restart grafana` | Pick up backend changes |
| `make test` | Go tests with the race detector, then Vitest |
| `make e2e` | Playwright against the running environment |
| `make lint` | gofmt, golangci-lint, ESLint, Prettier, TypeScript |
| `make fuzz` | Fuzz the spec parser, JSONPath compiler and OpenAPI discovery for 20 s each |
| `make provisioning` | Regenerate demo data source provisioning after changing an example |
| `go run ./cmd/mockapi` | Run the demo APIs on the host |

Grafana keeps the plugin binaries open, so restart it after rebuilding the backend. The
frontend is served from `dist/` directly.

## Testing strategy

| Layer | Tooling | Covers |
| --- | --- | --- |
| Runtime units | `go test` | Spec parsing and validation, schema subset, JSONPath, discovery, registry lifecycle, logging format |
| Runtime integration | `go test` + `httptest` mock APIs | Execution end to end: auth, pagination, time ranges, typing, truncation, errors |
| Security | `go test` | SSRF (private, metadata, DNS rebinding via dial checks, schemes), redirect credential stripping, header injection, path traversal, write refusal, limits, cancellation |
| Fuzzing | Go native fuzzing | Spec parser, JSONPath, OpenAPI discovery |
| API | `go test` against the resource handler | Role guard, lifecycle, conflicts, transient preview secrets, discovery → create |
| Data source | `go test` | Queries and frames, error sources, fail-closed checksum, health checks, lookups |
| Frontend units | Vitest + Testing Library | Schema validation mirror, helpers, schema-driven form, query editor states, JSON Schema against examples |
| End to end | Playwright + real Grafana | Discover → edit → test → publish → create data source → Explore → audit |

Tests are deterministic: the mock APIs generate data from a fixed anchor time and seeds,
so no test depends on the network or wall-clock data.

## Conventions

* **The Go runtime is authoritative.** Frontend validation exists for feedback only. Any
  rule that matters is enforced on the server.
* **No connector-specific code.** New API behaviors are spec features with validation,
  runtime support, schema updates, docs and tests.
* Read-only is a design invariant: do not add write methods.
* Keep labels on metrics bounded; never log secrets, parameter values or response bodies.
* TypeScript is strict. Use `@grafana/ui` components and `useStyles2` with Emotion.
  Import `React` in TSX files (classic JSX runtime).
* Commit messages explain why. Every behavior change comes with tests.

## Adding a field to the connector spec

1. Add it to `pkg/runtime/spec/spec.go`, then add normalization and validation with
   diagnostics that carry a JSON path.
2. Implement it in `pkg/runtime/execution` and cover it with an `httptest` test.
3. Mirror the type in `src/shared/types.ts` and expose it in the editor.
4. Update `schemas/connector.schema.json` and `docs/connector-specification.md`.
5. If discovery can infer it, update `pkg/runtime/openapi`.
