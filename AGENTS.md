# Working in this repository

- Follow the current [UI-first brief](docs/prototype/README.md). Build and verify simulated workflows before expanding production execution.
- Keep fixtures and persistence in the typed prototype services. Connect module screens to the same shared state. Use Grafana UI components and the active Grafana theme.
- Never solicit real credentials or make external API calls from the prototype. Keep actual Grafana security and datasource configuration outside its controls.
- Verify stitched product journeys in Playwright. Generate screenshots from the running app with the command in the prototype guide.

- Read the README and the architecture decision in `docs/0001-foundation.md` before changing plugin packaging, execution or provisioning.
- Use the tool versions and tasks in `mise.toml`. Commit lockfile changes alongside dependency changes.
- Keep the nested plugin manifest, Go SDK plugin ID, Compose allowlist and datasource provisioning aligned.
- Keep network authority out of query models. Changes to network execution need tests for destination restrictions, redirects, cancellation, size limits and redacted diagnostics as applicable.
- Run `mise run test`, `mise run build` and the Compose-backed `mise run e2e` before submitting integration changes. Report the checks actually run.
