# Data Studio

Connect Grafana to an HTTP API without writing plugin code.

Data Studio reads an OpenAPI 3 document and generates a **connector**: the connection
settings, the authentication, and one read-only operation per `GET` endpoint, with typed
parameters and a mapping from JSON responses to Grafana data frames. You review and refine
it, test it with live data, and publish an immutable version. Data sources created from a
version get a generated query editor, so dashboard authors pick an operation and fill in
its parameters, and never deal with URLs or JSON paths.

## Features

- **OpenAPI discovery** for OpenAPI 3.0 and 3.1 documents, pasted or uploaded.
- **Connector editor** for settings, bearer / API key / basic authentication, capabilities,
  pagination (page, offset, cursor), result fields and limits, plus a YAML/JSON view.
- **Live testing** with secrets that are used once and never stored.
- **Versioning**: semantic versions, checksums, deprecation, archiving, export and import.
- **Generated data source UI**: configuration and query editors, template variables,
  dropdowns filled from the API, alerting, and health checks.
- **Safe by default**: read-only requests, no access to private networks unless an
  administrator allows them, and strict time, size and row limits.

## Requirements

Grafana 13.0 or later.

## Getting started

1. Open **More apps → Data Studio → Connectors** and choose **New connector**.
2. Paste an OpenAPI document or pick an example, select operations and create the draft.
3. On the **Test** tab, enter the connection settings and run an operation.
4. On the **Publish** tab, publish version 1.0.0 and choose **Create data source**.
5. Build a dashboard with the new data source.

Organization **Editors** can create and test connectors; **Admins** publish them and change
their lifecycle.

## Configuration for administrators

```ini
[plugin.yesoreyeram-datastudio-app]
registry_path = /var/lib/grafana/datastudio   ; durable connector storage
allow_http = false                            ; plain HTTP APIs
allow_private_networks = false                ; private and loopback addresses
allowed_private_hosts =                       ; e.g. api.internal:8443

[plugin.yesoreyeram-datastudio-datasource]
allow_http = false
allow_private_networks = false
allowed_private_hosts =
```

Cloud metadata addresses are always blocked.
