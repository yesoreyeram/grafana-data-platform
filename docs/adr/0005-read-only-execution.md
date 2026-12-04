# 0005. Execution is read-only

* Status: Accepted
* Date: 2026-12-04

## Context

Dashboards refresh automatically, alert rules evaluate on a schedule, and viewers can
run queries. Any write operation reachable from a query could be triggered repeatedly
and by people who should not change upstream systems.

## Decision

Only `GET` capabilities are executable, and `policy.readOnly` must be `true`. Discovery
lists other methods with an explanation and excludes them from drafts. Validation
rejects them, and the executor refuses them again before sending a request.

## Consequences

* A connector can be shared broadly without granting write access to the upstream API.
* APIs that expose searches only through `POST` are not supported yet. A future record
  may allow explicitly approved, idempotent read-only `POST` operations.
* This is an invariant for contributors (see `AGENTS.md`).
* The OAuth 2.0 token request is the only `POST` the runtime sends. It exchanges client
  credentials for an access token and has no effect on the upstream data
  ([ADR 0011](0011-oauth2-retries-and-rate-limits.md)).
