# AGENTS.md

Guidance for coding agents working in this repository.

## What this is

A Grafana app plugin (`yesoreyeram-datastudio-app`, Go backend, Scenes UI) that bundles a
generic backend data source (`yesoreyeram-datastudio-datasource`, in `src/datasource`,
built to `dist/datasource`). Users turn OpenAPI documents into declarative, read-only
**connectors**. One runtime (`pkg/runtime`) executes them for previews and queries.

Read [docs/architecture.md](docs/architecture.md) first, then
[docs/connector-specification.md](docs/connector-specification.md).

## Commands

```bash
mise install && pnpm install
go test -race ./...                    # Go tests
pnpm run test:ci                       # Vitest
pnpm run typecheck && pnpm run lint && pnpm run format:check
golangci-lint run ./...                # v2.15, config in .golangci.yml
make build                             # frontend + backends into dist/
make up && make e2e                    # Grafana 13.3.2 + Playwright
```

All of these must pass before you commit. Grafana must be restarted to load new backend
binaries (`docker compose -f deploy/docker-compose.yaml restart grafana`).

## Invariants: do not break these

1. **Read-only.** Only `GET` is executable and `policy.readOnly` must be true. Never add
   write methods, even behind flags. The OAuth token request is the only `POST`.
2. **The Go runtime is authoritative.** Validate on the server; the frontend mirror is
   only for feedback.
3. **Secrets** are referenced by name, stored only in `secureJsonData`, never returned
   to the browser, never reachable from binding expressions, never logged.
4. **Network policy** runs at dial time (`policy.Network.DialContext`). Do not add HTTP
   clients that bypass `execution.Executor` (or, for document import, `pkg/app/fetch.go`).
5. **No connector-specific code.** Express API behaviors as spec features.
6. **Published versions are immutable**; data sources embed snapshots with checksums and
   fail closed on mismatch.
7. Caller identity comes from the plugin context only (`pkg/app` `guard`).
8. Metric labels stay bounded; spans and logs exclude parameter values and bodies.

## Where things go

| Change | Files |
| --- | --- |
| New spec field | `pkg/runtime/spec` (type, normalize, validate), `pkg/runtime/execution`, `src/shared/types.ts`, editor tab in `src/pages/detail`, `schemas/connector.schema.json`, docs, tests |
| New authentication method | Provider in `pkg/runtime/execution/auth.go`, fields and validation in `pkg/runtime/spec`, editor in `ConnectionTab.tsx`, schema, docs, tests |
| New API endpoint | `pkg/app/app.go` route with the right role, `src/api/client.ts`, test in `pkg/app/app_test.go` |
| New page | `src/pages`, registered in `src/pages/App.tsx` (and `src/plugin.json` includes for navigation) |
| New discovery source | A `discovery.Provider` in its own package under `pkg/runtime`, registered in `NewFactory` (`pkg/app`), with tests; rediscovery and the UI pick it up |
| New protocol | An adapter (execute and explain) in `pkg/runtime/execution/protocol.go`, the name in `spec.Protocols`, validation in `pkg/runtime/spec`, schema, docs, tests |
| Example connector | `examples/<name>/{openapi,connector}.yaml`, `examples/embed.go`, mock handler in `pkg/mockapi`, then `make provisioning` |

## Style

* Go: standard library first, `log/slog`, errors wrapped with `%w`, table-driven tests,
  `httptest` servers for integration tests.
* TypeScript: strict, `@grafana/ui` components, Emotion via `useStyles2`, `React` imported
  in TSX (classic JSX runtime), no `any`.
* Prefer small, focused commits whose messages explain why.
* Never put model names or tool identifiers in commits, code or docs.
