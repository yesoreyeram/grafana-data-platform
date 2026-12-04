# Contributing

Thanks for helping improve Data Studio.

1. Set up the toolchain: `mise install && pnpm install`.
2. Start the environment: `make up`, then open
   <http://localhost:3000/a/yesoreyeram-datastudio-app>.
3. Make your change with tests. See [docs/development.md](docs/development.md) for the
   layout and testing strategy, and [AGENTS.md](AGENTS.md) for the invariants every
   change must keep (read-only execution, server-side validation, secret handling,
   network policy).
4. Run `make lint test` and, for UI or flow changes, `make e2e`.
5. Open a pull request that explains the problem and the approach. Include screenshots
   for UI changes.

Significant design changes need an [ADR](docs/adr) in the same pull request.

Report security problems privately (see [docs/security.md](docs/security.md)).
