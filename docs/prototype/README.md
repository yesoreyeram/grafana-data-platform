# Data Studio prototype

The prototype runs inside the Grafana app plugin. It demonstrates the product workflow described in the [UI-first brief](https://gist.githubusercontent.com/yesoreyeram/2e125139d97025e597d7e33f77ddd42c/raw/5810ef161d8c881cd5d8216fef92995f0adb914e/requirements.md). A fixture workspace opens by default. In **Settings**, choose **Start empty** to try first-run onboarding or **Reset demo data** to restore the fixtures.

## Navigation

| Workspace | Build | Validate and share | Operate |
| --- | --- | --- | --- |
| Overview | Query Studio | Test Lab | Execution Inspector |
| Connectors | Pipeline Studio | Publishing Studio | Governance Studio |
| Connections | Function Studio | Consumer Playground | Settings |
| Capability Explorer | Semantic Studio | Agent Playground | |
| Data Catalog | | | |

```mermaid
flowchart LR
  A[Connector wizard] --> B[Connections]
  A --> C[Capability Explorer]
  B --> D[Query Studio]
  D --> E[Publishing Studio]
  F[Pipeline Studio] --> E
  G[Function Studio] --> E
  E --> H[Consumer Playground]
  E --> I[Agent Playground]
  J[Test Lab] --> K[Execution Inspector]
  D --> K
  F --> K
  I --> K
  A --> L[Data Catalog]
  E --> L
  M[Semantic Studio] --> L
```

Modules share a workspace. New connectors appear immediately in the capability explorer, connection form and catalog. Connections carry simulated version and health state into Query Studio. Saved queries, functions and pipelines appear as publication sources. Executions and audit entries reflect actions taken anywhere in the app.

## Guided scenarios

Open a scenario from Overview. The first card starts the connector wizard, the middle three select their matching pipeline, and the final two select the agent and maintenance workflows.

| Scenario | Walkthrough |
| --- | --- |
| Internal Order Management | Create a connector using the order template or paste an OpenAPI document. Disable unneeded operations, review the mapping, publish the connector, then create a connection. Run **List orders** with status **Failed** and inspect the table or chart. |
| Deployment Intelligence | Run **DeploymentHealth**. Select the join node to inspect the combined GitHub release, Prometheus error-rate and Kubernetes workload rows. Add and connect a filter before the output. Save and publish the result as a virtual datasource. |
| Customer Reliability | Run **CustomerHealth**. Inspect the CRM, Stripe and service-health records that share the canonical service key. Add an assertion to see a contract failure. |
| Telemetry Cost Optimization | Run **TelemetryCost**. Use the output columns to investigate monthly cost, dependent dashboards and the highest-cardinality label. Add an aggregation to sum the monthly costs. |
| AI Agent Integration | Open **Failed orders** in Agent Playground, inspect the generated schema, enter `{"status":"Failed"}` and invoke the tool. Replay with a simulated rate limit, then inspect the trace. |
| Connector Maintenance | In Test Lab, run **API schema change**. Edit Order Management’s response mapping from `status` to `state` and save. Rerun the same test, then publish the connector or a compatible data product version. |

## Execution boundary

| Working integration | Local simulation |
| --- | --- |
| Grafana app shell, Grafana navigation, native components and user theme. | The full authoring lifecycle, connector catalogs, connections, diagrams, query results, dependencies, publication and consumer configuration. |
| The **Open sample dashboard** link opens the PR 1 Grafana dashboard. It queries the existing Go datasource and deterministic local HTTP fixture through Grafana. | The workspace sends no connector requests, accepts synthetic `demo/` credential references and creates no Grafana datasources, dashboards, alerts or policies. |
| GitHub CI, Mise and the existing Compose setup remain the development entry points. | Agent responses, test failures, trace durations, health status, governance controls and MCP/REST/Assistant previews are deterministic simulations. |

The prototype uses a limited expression grammar, fixture-backed method-specific discovery and local single-browser storage. External formats are representative. There is no full OpenAPI, GraphQL, cURL, MCP or Postman interpretation, no arbitrary code, no real auth flow, and no browser-independent registry. The pipeline canvas uses accessible node buttons and deterministic graph layout. Connections are edited with checkbox controls. Reusable product publication snapshots typed rows, metadata and access options by version. The light and dark experiences inherit the user's Grafana preference.

## Replacing the mock implementation

- `src/prototype/model.ts` owns the domain records. `fixtures.ts` seeds datasets and related entities across modules.
- `services.ts` declares the typed asynchronous service interfaces and implements them using a shared observable workspace. Mutations publish a single state snapshot and persist it using a versioned localStorage key. Fixture data and results carry no real secrets.
- Modules receive the services through `PageProps`. Replace a service with a Grafana resource adapter behind the same interface. Change the central workspace subscription to reconcile authoritative server responses before changing any screens.
- Replace reads and discovery first. Add server-side validation, authenticated persistence and execution under Grafana permissions in later milestones. Resolve credentials through Grafana secure settings when a real connection is introduced. Keep mock and real modes distinguishable in the UI.

## Verification and screenshots

Run `mise run test` for strict TypeScript, Vitest, React Testing Library and the existing backend race tests. Start Grafana with `mise run build` and `mise run up`, install Playwright Chromium, then run `mise run e2e`.

To refresh the [module screenshots](screenshots), run:

```sh
STUDIO_SCREENSHOTS=docs/prototype/screenshots   mise exec -- pnpm test:e2e --grep 'all modules|light and dark'
```

The browser tests cover connector creation, connection and query persistence, visual pipeline editing, publication, consumer and agent invocation, contract failure recovery, workspace reset, theme behavior and the original native dashboard query.
