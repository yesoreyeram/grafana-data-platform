# 0003. Data sources embed checksummed connector snapshots

* Status: Accepted
* Date: 2026-12-04

## Context

Dashboards must not change behavior when someone edits or republishes a connector, and
they must keep working if the registry is unavailable, on another Grafana instance, or
after provisioning from files.

## Decision

Published versions are immutable and carry a `sha256` checksum of their canonical JSON.
When a data source is created or upgraded, its `jsonData` stores:

* `connector`: the full published definition (the snapshot);
* `connectorChecksum`: its checksum;
* the previous snapshot, to allow one-step rollback.

The data source backend verifies the checksum on every instance load and **fails
closed**: a mismatch rejects queries and health checks with a clear error.

## Consequences

* Queries never call the app or the registry; the data source is self-contained.
* Upgrades are explicit, per data source, with a rollback path.
* Provisioning works with standard Grafana files (`go run ./cmd/genprovisioning`); the
  checksum is optional there but verified when present.
* Editing `jsonData` by hand breaks the checksum on purpose.
* Fixes to a connector reach data sources only after an upgrade in each data source.
