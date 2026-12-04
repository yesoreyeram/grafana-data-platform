# Working in this repository

- Read the README and the architecture decision in `docs/0001-foundation.md` before changing plugin packaging, execution or provisioning.
- Use the tool versions and tasks in `mise.toml`. Commit lockfile changes alongside dependency changes.
- Keep the nested plugin manifest, Go SDK plugin ID, Compose allowlist and datasource provisioning aligned.
- Keep network authority out of query models. Changes to network execution need tests for destination restrictions, redirects, cancellation, size limits and redacted diagnostics as applicable.
- Run `mise run test`, `mise run build` and the Compose-backed `mise run e2e` before submitting integration changes. Report the checks actually run.
