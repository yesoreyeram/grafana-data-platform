# 0001. One app plugin that bundles a generic backend data source

* Status: Accepted
* Date: 2026-12-04

## Context

Data Studio needs authoring pages (connectors, discovery, testing, publishing, audit) and
a way for dashboards, alerting and Explore to query the published connectors. Grafana
registers plugin *types* at startup, so a new plugin type per connector is impossible
without a restart and a signed package per API.

## Decision

Ship one app plugin, `yesoreyeram-datastudio-app`, with a Go backend that serves the
authoring API. It bundles one nested, generic backend data source,
`yesoreyeram-datastudio-datasource`, declared in the app's `includes` and built to
`dist/datasource`. Each connector becomes data source **instances** of that one type,
each with its own configuration, secrets and pinned connector version.

Both backends link the same `pkg/runtime`, so previews and queries run identical code.

## Consequences

* One artifact to install, sign and upgrade; Grafana starts both backends (verified on
  Grafana 13.3.2).
* Connectors appear in the standard data source list, with permissions, provisioning,
  alerting, recorded queries and query caching handled by Grafana.
* All connectors share one plugin process and one data source type icon. Per-connector
  identity is conveyed by the instance name and the query editor.
* Operators configure network settings for both plugin IDs, because the app runs
  previews and the data source runs queries.
* A panel plugin was not needed: data frames render in Grafana's built-in panels.
