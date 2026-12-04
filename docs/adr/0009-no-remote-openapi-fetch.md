# 0009. OpenAPI documents are pasted or uploaded, not fetched

* Status: Superseded by [ADR 0010](0010-import-openapi-from-approved-urls.md)
* Date: 2026-12-04

## Context

Fetching an OpenAPI document from a URL is convenient, but it is another server-side
request path, often to internal hosts, and documents can be large or reference other
remote documents.

## Decision

For the MVP, discovery accepts pasted or uploaded JSON or YAML documents (and the bundled
examples). Remote `$ref`s are reported as unsupported. The documents are size-limited
and parsing is fuzzed.

## Consequences

* No new network path to secure for discovery.
* Users copy the document themselves. Importing from approved URLs (FR-047) is deferred;
  when added, it must reuse the dial-time network policy
  ([ADR 0007](0007-dial-time-network-policy.md)) and the existing size limits.
