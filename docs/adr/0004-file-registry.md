# 0004. File-based connector registry

* Status: Accepted
* Date: 2026-12-04

## Context

Drafts, published versions and audit events need storage. Plugins cannot add tables to
Grafana's database, and the hackathon scope does not include an external database.

## Decision

The app plugin keeps a registry with one JSON file per organization under
`registry_path`. Writes go to a temporary file followed by an atomic rename while a
process-wide lock is held. Without `registry_path` the registry is in memory and the app
logs a warning.

## Consequences

* Zero dependencies and easy backups; files are human-readable.
* Single writer only. With several **active** Grafana instances, edits on one are not
  seen by the others until restart, and concurrent writes can lose updates. Operators use
  one authoring instance or an active/passive pair on shared storage.
* Querying is unaffected in HA setups, because data sources embed their snapshots
  ([ADR 0003](0003-embedded-connector-snapshots.md)).
* Follow-up: persistence is confined to `registry.Store` (the `org` loader and `persist`). Extracting
  a storage interface behind it, with a database or Grafana app-platform
  (Kubernetes-style resource) backend, is the planned path for multi-instance
  deployments.
