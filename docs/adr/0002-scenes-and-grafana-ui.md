# 0002. Scenes pages and `@grafana/ui`

* Status: Accepted
* Date: 2026-12-04

## Context

The design mentions a modern component stack. Options were Tailwind with shadcn/ui, or
Grafana's own `@grafana/ui` and `@grafana/scenes`.

## Decision

Build the app as a Scenes `SceneApp`. Management screens are React components built with
`@grafana/ui` and styled with Emotion through `useStyles2`. The Explore page is a real
`EmbeddedScene` with a data source variable, time picker, query runner and `VizPanel`.

Tailwind and shadcn/ui are not used.

## Consequences

* The app inherits Grafana's light and dark themes, density, focus handling and
  accessibility work, and looks native next to core features.
* No global CSS: Tailwind's preflight would leak into Grafana's own UI, and shadcn's
  Radix primitives would duplicate components Grafana already ships.
* Bundles stay small because React, `@grafana/ui` and `@grafana/runtime` are provided by
  Grafana as externals.
* Scenes gives URL-synced routing, drilldowns and time ranges for free, at the cost of
  following Grafana's release cadence for `@grafana/scenes`.
