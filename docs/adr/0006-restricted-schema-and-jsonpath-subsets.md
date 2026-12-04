# 0006. Restricted JSON Schema and JSONPath subsets

* Status: Accepted
* Date: 2026-12-04

## Context

Connector definitions come from users and from imported files. Full JSON Schema
(`$ref`, `oneOf`, remote references) and full JSONPath (filters, scripts, recursive
descent) are expensive to evaluate, hard to render as forms, and a source of
denial-of-service and injection risks.

## Decision

* **Input and configuration schemas** support objects of `string`, `integer`, `number`,
  `boolean` and arrays of those, with `enum`, `default`, numeric and length bounds,
  `pattern`, `format` (`date-time`, `uri` and similar), `required`, `deprecated` and the
  `x-options` extension for dynamic lookups. Nesting is limited to depth 8. Discovery
  resolves local `$ref`s in OpenAPI documents before producing this subset.
* **JSONPath** supports the root, child members, quoted members, array indexes and the
  `[*]` wildcard. Filters, recursive descent, slices and scripts are rejected at
  validation time.
* Unsupported constructs produce diagnostics with a JSON path instead of being ignored.

## Consequences

* Every schema renders as a form and validates identically in Go and TypeScript.
* Evaluation cost is linear in the document size.
* Some APIs need a coarser extraction plus field paths, or cannot be modeled yet.
  Extending the subsets requires a new record.
