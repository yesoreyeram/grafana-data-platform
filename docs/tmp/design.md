# Grafana Data Studio — Design Proposal

## 1. Summary

Grafana Data Studio is a proposed Grafana app plugin that enables users to create, discover, configure, test and publish custom data sources at runtime without developing or compiling connector-specific plugins.

The solution consists of a Grafana app plugin, a generic backend data source plugin and a shared declarative connector runtime written in Go.

Users provide an API specification or manually define a connector. Data Studio discovers available capabilities, generates configuration and query editors, validates input and output contracts, and creates a standard Grafana data source instance.

The resulting data sources can be consumed through existing Grafana experiences such as Dashboards, Explore, Alerting and template variables.

The longer-term vision is to establish a common capability abstraction that enables reusable queries, composite data sources, federated computation, semantic discovery, AI agent integration and operational automation.

**Project principle: Define once. Consume everywhere.**

---

## 2. Problem statement

Grafana's data source ecosystem is one of its strongest differentiators. However, the current integration model introduces several limitations:

- Developing dedicated data source plugins requires specialized frontend and backend engineering.
- Common integration requirements such as authentication, pagination, HTTP execution, response parsing and configuration are repeatedly implemented.
- Supporting niche, proprietary and customer-specific APIs through dedicated plugins is often economically impractical.
- Generic data source plugins provide flexibility but require users to understand underlying API details.
- Integration knowledge is frequently embedded within individual dashboard queries.
- Available data source capabilities are not consistently discoverable through a common machine-readable contract.
- Query authoring experiences vary significantly between plugins.
- AI agents require additional integration knowledge to discover and consume existing data sources.
- Testing, versioning and lifecycle management of reusable integration definitions are fragmented.

The objective is not to replace existing data source plugins. It is to introduce an alternative integration model for systems that can be represented through declarative capabilities.

---

## 3. Goals

### 3.1 Primary goals

- Enable runtime creation of custom Grafana data source instances.
- Eliminate connector-specific compilation and deployment for supported integrations.
- Automatically discover capabilities from API specifications.
- Generate domain-specific configuration and query editors from declarative schemas.
- Provide a deterministic, backend-first execution runtime.
- Return standard Grafana DataFrames.
- Integrate with existing Grafana functionality without requiring Grafana core modifications.
- Centralize reusable integration knowledge.
- Reduce the engineering effort required to develop and maintain suitable integrations.
- Establish a foundation for future data source composition and capability discovery.

### 3.2 Secondary goals

- Support connector import and export.
- Enable versioned and reusable connector definitions.
- Provide query previews and execution diagnostics.
- Support standardized contract testing.
- Establish a machine-readable capability catalog.
- Enable future integration with Grafana Assistant and MCP.
- Keep the underlying connector runtime independent of Grafana-specific frontend APIs.

### 3.3 Non-goals for the MVP

- Replacing Grafana's existing plugin SDK.
- Replacing Infinity or existing dedicated data source plugins.
- Supporting every possible API, protocol or authentication mechanism.
- Dynamically generating or executing arbitrary Go, JavaScript or Python code.
- Building a distributed SQL execution engine.
- Cross-data-source federation.
- Durable workflow orchestration.
- Write operations and automated remediation.
- Event subscriptions and streaming.
- A public connector marketplace.
- Automatic semantic entity resolution.
- AI-dependent query execution.
- Grafana core modifications.

These capabilities may be considered in subsequent phases.

---

## 4. Product vision

Data Studio should progressively evolve Grafana's integration model from plugins to reusable capabilities.

| Generation     | Abstraction                            |
| -------------- | -------------------------------------- |
| Existing model | Installed data source plugins          |
| Phase 1        | Runtime-defined connectors             |
| Phase 2        | Discoverable and reusable capabilities |
| Phase 3        | Composable virtual data sources        |
| Phase 4        | Universal data and action interfaces   |
| Phase 5        | Operational data fabric                |

The MVP concentrates exclusively on the first generation of this evolution.

### Core user journey

```mermaid
flowchart LR
    A[Connect] --> B[Discover]
    B --> C[Configure]
    C --> D[Test]
    D --> E[Publish]
    E --> F[Query in Grafana]
```

---

## 5. Proposed solution

### 5.1 Selected architecture

Use a standalone Grafana app plugin accompanied by a generic backend data source plugin.

The app plugin provides the authoring and management experience.

The data source plugin integrates with Grafana's existing query execution and visualization infrastructure.

Both components consume a common connector specification and execution runtime.

```mermaid
flowchart TB
    subgraph Grafana
        APP[Data Studio App Plugin]
        DASH[Dashboards]
        EXP[Explore]
        ALERT[Alerting]
        VAR[Template Variables]
        DS[Generic Data Source Plugin]
    end

    APP --> REG[Connector Registry]
    APP --> DISC[Discovery Engine]
    APP --> PREVIEW[Query Preview API]

    DISC --> REG

    DASH --> DS
    EXP --> DS
    ALERT --> DS
    VAR --> DS

    DS --> REG
    DS --> RUNTIME[Generic Go Runtime]
    PREVIEW --> RUNTIME

    RUNTIME --> HTTP[HTTP Adapter]
    HTTP --> API[External APIs]

    RUNTIME --> FRAME[DataFrame Adapter]
    FRAME --> DS

    RUNTIME --> OBS[Telemetry and Audit]
```

The diagram describes logical component boundaries. Components do not necessarily need to run as independent services.

### 5.2 Architectural decisions

| Decision                   | Selected approach                       |
| -------------------------- | --------------------------------------- |
| Grafana integration        | App plugin + generic data source plugin |
| Frontend                   | React and TypeScript                    |
| Backend                    | Go                                      |
| Connector specification    | Declarative JSON/YAML                   |
| Schema representation      | JSON Schema                             |
| Initial discovery          | OpenAPI                                 |
| Initial execution protocol | HTTP REST                               |
| Output format              | Grafana DataFrames                      |
| Execution location         | Backend                                 |
| Query editor               | Schema-driven React renderer            |
| Custom code execution      | Not supported                           |
| AI dependency              | None                                    |
| Runtime architecture       | Grafana-independent core                |
| Connector versions         | Immutable published definitions         |
| Credentials                | Grafana-managed secure configuration    |
| Deployment                 | Standard Grafana plugin deployment      |

The proposal assumes a new codebase rather than extending Infinity directly. Suitable existing components may be evaluated for reuse where licensing, architecture and ownership permit, but the project must not depend on modifying Infinity.

---

## 6. Terminology and resource model

The system distinguishes connector definitions, configured data source instances and executable operations.

### Connector

A reusable, declarative description of how to interact with an external system.

Examples:

- GitHub REST API
- Stripe API
- Internal Order Management API

A connector contains authentication requirements, capability definitions, input schemas, response mappings and execution policies.

It must not contain actual credentials.

### Connection

A configured instance of a connector.

Examples:

- Engineering GitHub organization
- Production Order Management API
- Finance Stripe account

For the MVP, a connection maps directly to a standard Grafana data source instance.

### Capability

A typed operation supported by a connector.

Examples:

- List repositories
- Retrieve orders
- Discover customers
- Retrieve deployment history

Capabilities may eventually support queries, actions, events, resources and functions.

The MVP supports read-oriented query and resource discovery capabilities only.

### Query

An invocation of a capability with supplied parameters.

### Contract

A machine-readable description of valid inputs, output fields, output types and execution constraints.

### Connector version

An immutable published revision of a connector definition.

### Resource relationships

```mermaid
erDiagram
    CONNECTOR ||--o{ CONNECTOR_VERSION : contains
    CONNECTOR_VERSION ||--o{ CAPABILITY : defines
    CONNECTOR_VERSION ||--o{ CONNECTION : configures
    CAPABILITY ||--|| INPUT_SCHEMA : accepts
    CAPABILITY ||--|| OUTPUT_CONTRACT : returns
    CONNECTION ||--o{ QUERY : executes
    CAPABILITY ||--o{ QUERY : invoked_by
```

---

## 7. User personas

| Persona               | Responsibility                                | Primary value                            |
| --------------------- | --------------------------------------------- | ---------------------------------------- |
| Connector author      | Creates and maintains integration definitions | Reduced plugin development effort        |
| Grafana administrator | Configures connections and credentials        | Centralized configuration and governance |
| Dashboard author      | Selects capabilities and supplies parameters  | Simplified query authoring               |
| Platform engineer     | Standardizes organizational integrations      | Reuse and maintainability                |
| Solutions engineer    | Integrates customer-specific systems          | Faster proofs of concept                 |
| AI agent              | Discovers and invokes authorized capabilities | Structured, reusable access to data      |

A connector author and a dashboard author should not need the same level of technical knowledge.

---

## 8. User experience

### 8.1 Data Studio landing page

The app plugin provides a dedicated workspace for managing connectors.

```text
┌────────────────────────────────────────────────────────────┐
│ Data Studio                              + New connector   │
├────────────────────────────────────────────────────────────┤
│ Connectors | Connections | Discovery | Execution history  │
│                                                            │
│ Search connectors...                                       │
│                                                            │
│ Name              Version    Connections    Status         │
│ GitHub            1.2.0      3              Published      │
│ Order Management  1.0.0      2              Published      │
│ Internal CRM      Draft      0              Draft          │
│                                                            │
│ Recent activity                                            │
│ Order Management v1.0.0 published                          │
│ GitHub connector contract updated                          │
└────────────────────────────────────────────────────────────┘
```

The MVP should prioritize connector creation and management. Additional navigation items can remain deferred.

### 8.2 Create connector

Users choose a connector creation method:

- Import an OpenAPI document.
- Paste an OpenAPI document.
- Manually create a connector.

Future methods may include cURL, Postman collections, GraphQL introspection, MCP discovery and AI-assisted authoring.

```text
┌──────────────────────────────────────────────┐
│ Create connector                             │
├──────────────────────────────────────────────┤
│ Name: Order Management                       │
│                                              │
│ Creation method                              │
│ (*) Import OpenAPI                           │
│ ( ) Paste specification                      │
│ ( ) Manual configuration                     │
│                                              │
│ Specification URL                            │
│ https://orders.example.com/openapi.json       │
│                                              │
│                     [Discover capabilities]  │
└──────────────────────────────────────────────┘
```

### 8.3 Discover capabilities

The discovery engine parses the supplied specification and generates candidate operations.

```text
┌───────────────────────────────────────────────────────────┐
│ Order Management / Discovered capabilities                │
├───────────────────────────────────────────────────────────┤
│ Search operations...                                      │
│                                                           │
│ [x] GET  /orders             List orders                  │
│ [x] GET  /orders/{id}        Retrieve order               │
│ [x] GET  /orders/statistics  Order statistics             │
│ [ ] GET  /customers         List customers               │
│ [ ] POST /orders             Create order        Disabled │
│                                                           │
│ Selected: 3 operations                                    │
│                                                           │
│                  [Configure selected capabilities]       │
└───────────────────────────────────────────────────────────┘
```

Each operation exposes:

- Operation identifier.
- Human-readable name and description.
- HTTP method and endpoint.
- Required and optional parameters.
- Supported authentication schemes.
- Request schema.
- Response schema.
- Discovery provenance.
- Supported or unsupported status.
- Validation status.

Operations that cannot be safely represented by the runtime must remain disabled with an explanation.

### 8.4 Configure capability

Users review and customize discovered operations.

```text
┌─────────────────────────────────────────────────────┐
│ Configure capability: List orders                   │
├─────────────────────────────────────────────────────┤
│ Operation ID: listOrders                            │
│ Display name: List orders                           │
│ Method: GET                                         │
│ Path: /orders                                       │
│                                                     │
│ Parameters                                          │
│ Name       Type       Required     Control           │
│ status     string     No           Dropdown          │
│ limit      integer    No           Number            │
│                                                     │
│ Response mapping                                    │
│ Root: $.orders                                      │
│                                                     │
│ Field           Source          Type                 │
│ order_id        $.id            string               │
│ created_at      $.created_at    time                 │
│ amount          $.amount        number               │
│ status          $.status        string               │
│                                                     │
│                          [Preview] [Save draft]     │
└─────────────────────────────────────────────────────┘
```

### 8.5 Preview and test

The user supplies sample connection credentials through supported secure mechanisms and invokes a selected read-only operation.

The preview displays:

- HTTP response status.
- Duration.
- Response size.
- Parsed output.
- DataFrame schema.
- Validation errors.
- Sanitized execution diagnostics.

```text
┌────────────────────────────────────────────────────┐
│ Preview: List orders                               │
├────────────────────────────────────────────────────┤
│ Status: [Failed ▼]      Limit: [100]               │
│                                        [Run query] │
│                                                    │
│ Result | Schema | Diagnostics                      │
│                                                    │
│ order_id    created_at           amount   status   │
│ ORD-1001    2026-12-01 10:30      120.00   failed   │
│ ORD-1002    2026-12-01 10:45       85.00   failed   │
│                                                    │
│ 200 OK | 142ms | 2 rows                            │
└────────────────────────────────────────────────────┘
```

### 8.6 Publish connector

Publishing validates the connector definition and creates an immutable version.

Users can subsequently create one or more Grafana data source instances from that connector version.

```text
┌──────────────────────────────────────────────┐
│ Publish connector                            │
├──────────────────────────────────────────────┤
│ Name: Order Management                       │
│ Version: 1.0.0                               │
│                                              │
│ [✓] Specification valid                      │
│ [✓] Supported operations                     │
│ [✓] Parameter contracts                      │
│ [✓] Response mappings                        │
│                                              │
│ 3 enabled capabilities                       │
│                                              │
│                     [Publish connector]      │
│                     [Create data source]     │
└──────────────────────────────────────────────┘
```

Publishing a connector does not automatically grant access to external systems or credentials.

### 8.7 Configure a Grafana data source instance

The user creates a standard Grafana data source using the installed generic Studio data source plugin.

The configuration editor allows users to select or import a published connector version, configure its endpoint, provide credentials and run a health check.

```text
┌────────────────────────────────────────────────┐
│ Order Management                               │
│ Connections / Data sources                     │
├────────────────────────────────────────────────┤
│ Plugin type: Data Studio                       │
│ Connector: Order Management                    │
│ Version: 1.0.0                                 │
│                                                │
│ Base URL                                       │
│ https://orders.example.com                     │
│                                                │
│ Authentication                                 │
│ Bearer token: ***************                   │
│                                                │
│                                [Save & test]   │
└────────────────────────────────────────────────┘
```

### 8.8 Generated query editor

The query editor is generated from the connector capability definition.

```text
┌────────────────────────────────────────────────┐
│ Query A                                        │
├────────────────────────────────────────────────┤
│ Data source: Order Management                  │
│                                                │
│ Operation: [Order statistics ▼]               │
│ Metric:    [Failed orders ▼]                   │
│ Group by:  [Status ▼]                          │
│                                                │
│                                 [Run queries] │
└────────────────────────────────────────────────┘
```

A dashboard author does not need to understand HTTP methods, response parsing, authentication or pagination.

---

## 9. System components

### 9.1 Data Studio app plugin

Responsibilities:

- Connector management UI.
- OpenAPI import.
- Capability discovery and selection.
- Connector definition editor.
- Draft management.
- Preview and validation.
- Publishing and version management.
- Connector import and export.
- Data source creation workflow.
- Execution diagnostics.
- Navigation and management experiences.

The app plugin should contain authoring and lifecycle management logic, not the production dashboard query execution path.

### 9.2 Generic data source plugin

Responsibilities:

- Standard Grafana data source configuration.
- Connector selection and configuration.
- Dynamic query editor rendering.
- Backend query execution.
- Connection health checking.
- Resource discovery endpoints.
- Template variable support where implemented.
- DataFrame output.
- Grafana-specific error handling.

All connector instances use the same plugin type.

### 9.3 Connector registry

Responsibilities:

- Store connector identities.
- Store mutable drafts.
- Store immutable published versions.
- Retrieve definitions.
- Validate uniqueness.
- Manage lifecycle states.
- Track definition checksums.
- Support connector export and import.

The registry must not store plaintext credentials.

### 9.4 Discovery engine

Responsibilities:

- Parse supported API specifications.
- Resolve supported schema references.
- Extract operation metadata.
- Extract input parameter schemas.
- Extract response schema candidates.
- Identify authentication requirements.
- Normalize discovered operations.
- Identify unsupported features.
- Generate an editable connector draft.

### 9.5 Declarative execution runtime

Responsibilities:

- Compile validated definitions into internal execution plans.
- Validate invocation parameters.
- Construct HTTP requests.
- Resolve credentials.
- Apply network security policies.
- Execute requests with cancellation and timeouts.
- Handle supported pagination.
- Parse responses.
- Normalize output fields.
- Enforce resource limits.
- Return typed execution results.

### 9.6 Schema-driven form renderer

Responsibilities:

- Render supported input types.
- Render configuration forms.
- Render capability parameter forms.
- Apply required field validation.
- Apply enumerations and default values.
- Support dependent fields in future phases.
- Provide consistent Grafana-native UX.

### 9.7 DataFrame adapter

Responsibilities:

- Convert normalized tabular results into Grafana DataFrames.
- Enforce field types.
- Handle null values.
- Convert supported timestamp formats.
- Return appropriate per-query errors.
- Support table and time-series output contracts.

### 9.8 Observability subsystem

Responsibilities:

- Structured execution logging.
- Request and execution metrics.
- Distributed tracing.
- Sanitized diagnostics.
- Audit events for lifecycle changes.
- Runtime health information.

---

## 10. Grafana integration architecture

### 10.1 Dynamic data source instances, not dynamic plugin types

Grafana already distinguishes installed plugin types from configured data source instances.

Data Studio uses this model directly.

```mermaid
flowchart TB
    P[Generic Studio Data Source Plugin]

    P --> A[GitHub Instance]
    P --> B[Order Management Instance]
    P --> C[Internal CRM Instance]
    P --> D[Stripe Instance]

    A --> R[Shared Execution Runtime]
    B --> R
    C --> R
    D --> R
```

Each configured instance has:

- A standard Grafana data source UID.
- A connector identifier.
- A pinned connector version.
- Connection-specific configuration.
- Independently managed credentials.
- Execution policy overrides, where permitted.

No connector-specific plugin binary is generated.

### 10.2 Plugin packaging

The logical distribution consists of:

1. A Grafana app plugin.
2. A generic backend data source plugin.
3. Shared Go and TypeScript packages.

For the initial implementation, the app and data source should be maintained in a single repository.

Whether they are distributed as nested plugins or separate installable plugin packages must be verified against the selected Grafana version and plugin packaging requirements.

### 10.3 Grafana backend interface mapping

| Grafana interface                                  | Usage                                             |
| -------------------------------------------------- | ------------------------------------------------- |
| `QueryData`                                        | Execute selected connector capabilities           |
| `CheckHealth`                                      | Validate connection configuration and credentials |
| `CallResource`                                     | Discovery metadata, previews and resource lookup  |
| `CollectMetrics`                                   | Expose supported runtime metrics                  |
| Configuration editor                               | Render connection configuration                   |
| Query editor                                       | Render capability-specific parameter controls     |
| `metricFindQuery` or supported variable interfaces | Future dynamic template variable retrieval        |

The exact SDK interfaces and registration mechanisms must be validated against the target Grafana and plugin SDK versions.

### 10.4 Data source configuration

Illustrative provisioning configuration:

```yaml
apiVersion: 1

datasources:
  - name: Order Management
    uid: order-management-prod
    type: example-studio-datasource
    access: proxy

    jsonData:
      connectorId: order-management
      connectorVersion: 1.0.0
      baseURL: https://orders.example.com

      execution:
        timeout: 10s
        maxRows: 10000

    secureJsonData:
      apiToken: ${ORDER_API_TOKEN}
```

The plugin ID is a placeholder.

The final production implementation must resolve whether connector definitions are embedded in the data source configuration or referenced through an independently persisted registry.

### 10.5 Query model

Illustrative saved dashboard target:

```json
{
  "refId": "A",
  "datasource": {
    "uid": "order-management-prod",
    "type": "example-studio-datasource"
  },
  "operation": "listOrders",
  "parameters": {
    "status": "failed",
    "limit": 100
  }
}
```

The query model must remain compact. It should not duplicate the entire connector definition in every dashboard panel.

### 10.6 Existing Grafana consumers

| Consumer           | Integration                                         |
| ------------------ | --------------------------------------------------- |
| Dashboards         | Standard backend DataFrame queries                  |
| Explore            | Standard data source query execution                |
| Alerting           | Backend queries returning compatible alerting data  |
| Template variables | Explicitly designated resource discovery operations |
| Provisioning       | Connector definitions and configured instances      |
| Assistant          | Future capability discovery integration             |
| MCP                | Future typed capability exposure                    |

Alerting compatibility depends on the output shape, execution semantics and supported backend interfaces. It must not be assumed for every discovered API operation.

---

## 11. Connector specification

### 11.1 Design principles

The connector specification is the central architectural contract.

It should be:

- Declarative.
- Human-readable.
- Machine-readable.
- Versioned.
- Validatable.
- Portable.
- Deterministic.
- Explicit about security-sensitive behaviour.
- Independent of frontend implementation details.
- Extensible without arbitrary executable code.

JSON is the canonical internal serialization. YAML can be supported as an authoring and export format.

### 11.2 Example connector definition

```yaml
apiVersion: studio.grafana.io/v1alpha1
kind: Connector

metadata:
  id: order-management
  name: Order Management
  version: 1.0.0
  description: Internal order management integration

connection:
  protocol: http

  configuration:
    type: object
    required:
      - baseURL
    properties:
      baseURL:
        type: string
        format: uri

  authentication:
    type: bearer
    credentialRef: apiToken

  secrets:
    - name: apiToken
      required: true

discovery:
  provider: openapi
  source: imported-specification

capabilities:
  - id: listOrders
    name: List orders
    description: Retrieve orders matching the supplied filters
    type: query

    inputSchema:
      type: object
      properties:
        status:
          type: string
          title: Order status
          enum:
            - completed
            - failed
            - pending

        limit:
          type: integer
          title: Maximum results
          minimum: 1
          maximum: 1000
          default: 100

    execution:
      protocol: http
      method: GET
      path: /orders

      queryParameters:
        status:
          from: input.status
        limit:
          from: input.limit

      pagination:
        type: none

    output:
      format: table

      extraction:
        type: jsonpath
        expression: $.orders

      fields:
        - name: order_id
          source: $.id
          type: string
          nullable: false

        - name: created_at
          source: $.created_at
          type: time
          format: RFC3339
          nullable: false

        - name: amount
          source: $.amount
          type: float64
          nullable: true

        - name: status
          source: $.status
          type: string
          nullable: false

    policy:
      readOnly: true
      timeout: 10s
      maxRows: 10000
      maxResponseBytes: 5242880
      maxRequests: 5

  - id: getOrder
    name: Retrieve order
    type: query

    inputSchema:
      type: object
      required:
        - orderId
      properties:
        orderId:
          type: string
          maxLength: 128

    execution:
      protocol: http
      method: GET
      path: /orders/{orderId}

      pathParameters:
        orderId:
          from: input.orderId

    output:
      format: table
      extraction:
        type: jsonpath
        expression: $
      fields:
        - name: order_id
          source: $.id
          type: string

        - name: status
          source: $.status
          type: string

    policy:
      readOnly: true
      timeout: 10s
      maxRows: 1
```

### 11.3 Supported input types

| Type               | Default UI control                     |
| ------------------ | -------------------------------------- |
| String             | Text input                             |
| String enumeration | Dropdown                               |
| Integer            | Number input                           |
| Number             | Number input                           |
| Boolean            | Checkbox or switch                     |
| Date               | Date picker                            |
| Date-time          | Date-time picker                       |
| Array of strings   | Multi-select or supported list control |

Complex nested objects, polymorphic schemas, unrestricted dictionaries and arbitrary request bodies are deferred unless explicitly implemented.

### 11.4 Output types

Initial normalized types:

- String
- Boolean
- Integer
- Float
- Time
- Nullable scalar

The runtime must define explicit conversion rules. Failed conversions must produce deterministic validation errors rather than silently corrupting data.

### 11.5 Execution expressions

The MVP should support restricted parameter references:

```text
input.status
input.limit
connection.baseURL
context.timeRange.from
context.timeRange.to
```

Expressions are resolved by a bounded evaluator.

Arbitrary scripting, filesystem access, shell execution and network access through expressions are prohibited.

Secrets are resolved separately by the credential subsystem and must not be exposed through general-purpose expressions.

---

## 12. Capability discovery

### 12.1 Discovery pipeline

```mermaid
flowchart LR
    A[OpenAPI document] --> B[Parse]
    B --> C[Resolve supported references]
    C --> D[Extract operations]
    D --> E[Normalize schemas]
    E --> F[Classify capabilities]
    F --> G[Apply safety rules]
    G --> H[Generate connector draft]
    H --> I[Author review]
```

### 12.2 OpenAPI import

The importer should initially support a documented subset of OpenAPI 3.x.

Responsibilities:

- Parse JSON and YAML.
- Validate the document.
- Resolve supported local schema references.
- Extract server URL candidates.
- Extract operation IDs and descriptions.
- Extract path and query parameters.
- Extract required fields and enumerations.
- Identify declared authentication schemes.
- Identify supported response schemas.
- Classify operations.
- Produce diagnostics for unsupported features.

External references should be disabled initially or resolved only through explicitly controlled network policies.

### 12.3 Discovery provenance

Every discovered capability should carry provenance information.

| Provenance      | Meaning                                              |
| --------------- | ---------------------------------------------------- |
| Declared        | Explicitly represented in an imported specification  |
| Adapter-defined | Supplied by a trusted discovery adapter              |
| Inferred        | Suggested from sample responses or documentation     |
| Verified        | Successfully tested against an authorized connection |

A capability may be both declared and verified.

Discovery does not imply that an operation is safe, authorized or successfully executable.

### 12.4 Read-only classification

For the MVP:

- Import supported GET operations.
- Exclude POST, PUT, PATCH and DELETE operations.
- Do not automatically execute discovered endpoints.
- Require author review before publication.
- Treat GET as a candidate read operation, not a guarantee of harmless behaviour.
- Enforce endpoint and operation policies at execution time.

Some legitimate read APIs use POST. Support for those can be introduced later through explicit operation classification and policy review.

### 12.5 Discovery limitations

OpenAPI documents may not describe:

- Pagination conventions.
- Actual credential permissions.
- Rate limits.
- Business semantics.
- Runtime response variations.
- Supported filters.
- Useful DataFrame mappings.
- Undocumented API behaviour.

Data Studio must allow manual correction and enrichment rather than promising fully automatic integration for arbitrary APIs.

### 12.6 Future discovery providers

```go
type DiscoveryProvider interface {
    Discover(
        ctx context.Context,
        input DiscoveryInput,
    ) (DiscoveryResult, error)
}
```

Potential providers:

- OpenAPI
- GraphQL
- MCP
- SQL information schema
- Prometheus metadata
- Kubernetes discovery APIs
- Existing Grafana plugin manifests
- HTTP response sampling
- AI-assisted documentation interpretation

The interface is illustrative and should be refined during implementation.

---

## 13. Generic execution runtime

### 13.1 Responsibilities and boundaries

The runtime should be implemented as a standalone Go package.

Grafana-specific request and DataFrame handling belong in adapters.

The core runtime should operate on:

- Validated connector definitions.
- Connection configuration.
- Typed invocation parameters.
- Execution context.
- Credential providers.
- Network policy.
- Normalized output records.

### 13.2 Execution sequence

```mermaid
sequenceDiagram
    participant G as Grafana
    participant D as Studio Data Source
    participant C as Definition Resolver
    participant P as Policy Engine
    participant R as Execution Runtime
    participant A as External API

    G->>D: QueryData request
    D->>C: Resolve pinned connector
    C-->>D: Validated definition
    D->>P: Validate operation and invocation
    P-->>D: Authorized execution context
    D->>R: Execute capability
    R->>R: Validate and bind inputs
    R->>R: Resolve credentials
    R->>A: HTTP request
    A-->>R: Response
    R->>R: Parse and validate output
    R-->>D: Normalized records
    D->>D: Convert to DataFrames
    D-->>G: QueryData response
```

### 13.3 Execution context

Illustrative internal Go model:

```go
type Invocation struct {
    ConnectorID      string
    ConnectorVersion string
    CapabilityID     string
    Parameters       map[string]any
    TimeRange        TimeRange
}

type ExecutionContext struct {
    OrganizationID string
    ConnectionUID  string
    Caller          CallerIdentity
    Limits          ExecutionLimits
}

type Executor interface {
    Execute(
        ctx context.Context,
        executionContext ExecutionContext,
        invocation Invocation,
    ) (ExecutionResult, error)
}
```

Caller identity must originate from trusted Grafana execution context, not user-supplied query parameters.

Scheduled alert execution must have explicitly defined authorization semantics.

### 13.4 HTTP request execution

The HTTP adapter must support:

- HTTPS endpoints.
- GET requests.
- Path parameter substitution.
- Query parameter serialization.
- Supported authentication providers.
- Configured request timeouts.
- Context cancellation.
- Bounded response bodies.
- Connection pooling.
- Safe redirect handling.
- Structured error classification.

HTTP clients and transports should be reused where appropriate without leaking credentials or configuration across connections.

### 13.5 Pagination

Hackathon MVP:

- No pagination.
- Optionally one explicit pagination strategy if time permits.

Subsequent MVP hardening:

- Page number.
- Offset and limit.
- Cursor-based pagination.
- Link-based pagination with URL validation.

Every paginated operation must have:

- Maximum page count.
- Maximum request count.
- Maximum total response bytes.
- Maximum row count.
- Deadline.
- Repeated cursor detection.
- Explicit truncation reporting.

### 13.6 Retry strategy

Retries must be bounded and limited to operations explicitly eligible for retry.

Recommended initial behaviour:

- No retry by default during the hackathon.
- Optional retry for transient transport failures and selected server errors.
- Respect supported `Retry-After` responses.
- Use bounded exponential backoff.
- Preserve the original execution deadline.
- Do not retry authentication or input validation failures.

### 13.7 Response processing

```mermaid
flowchart LR
    A[HTTP response] --> B[Bounded body reader]
    B --> C[JSON parser]
    C --> D[Record extraction]
    D --> E[Field mapping]
    E --> F[Type conversion]
    F --> G[Contract validation]
    G --> H[Normalized records]
    H --> I[DataFrame adapter]
```

The initial implementation should support JSON responses only.

CSV, XML, NDJSON, HTML and binary formats can be added through separate decoder interfaces.

### 13.8 Error model

The runtime should expose stable error categories.

| Category       | Examples                       |
| -------------- | ------------------------------ |
| Configuration  | Missing connector definition   |
| Validation     | Invalid input parameter        |
| Authentication | Missing or rejected credential |
| Authorization  | Operation not permitted        |
| Network policy | Disallowed destination         |
| Transport      | Connection failure             |
| Timeout        | Execution deadline exceeded    |
| Rate limit     | Upstream HTTP 429              |
| Upstream       | External service error         |
| Parsing        | Invalid JSON response          |
| Contract       | Missing required output field  |
| Resource limit | Response or row limit exceeded |
| Internal       | Unexpected runtime failure     |

User-facing errors should be actionable and sanitized.

Raw authorization headers, credential values, sensitive response bodies and internal stack traces must not be exposed by default.

---

## 14. Dynamic configuration and query editors

### 14.1 Design

The frontend renderer consumes normalized schemas instead of connector-specific React components.

```mermaid
flowchart TB
    SPEC[Connector definition]
    SPEC --> CONFIG[Connection schema]
    SPEC --> INPUT[Capability input schema]
    SPEC --> META[Presentation metadata]

    CONFIG --> CE[Generated configuration editor]
    INPUT --> QE[Generated query editor]
    META --> CE
    META --> QE
```

### 14.2 Presentation hints

JSON Schema describes validation. Additional presentation metadata may improve the user experience.

```yaml
inputSchema:
  type: object
  properties:
    environment:
      type: string
      enum:
        - production
        - staging

    limit:
      type: integer
      minimum: 1
      maximum: 1000
      default: 100

presentation:
  fields:
    environment:
      widget: select
      label: Environment

    limit:
      widget: number
      label: Maximum results
      helpText: Maximum number of records to retrieve
```

Presentation metadata must not override backend validation or authorization.

### 14.3 Frontend validation

Frontend validation provides immediate feedback for:

- Missing required values.
- Invalid types.
- Unsupported enumeration values.
- Out-of-range numbers.
- Invalid configuration.

Backend validation remains mandatory because saved queries and API requests can bypass the frontend.

### 14.4 Template variables

Future support should allow capability parameters to reference Grafana template variables.

Substitution must occur before backend validation, with proper handling of scalar and multi-value inputs.

Raw string substitution into URLs or executable expressions must be avoided.

### 14.5 Dynamic resource lookup

Future enhancement:

```yaml
parameters:
  repository:
    type: string

    options:
      capability: listRepositories
      valueField: full_name
      labelField: name
```

This enables dependent dropdowns such as:

Organization → Repository → Environment → Deployment.

Lookup operations must follow the same authorization, request limits and execution policies as ordinary queries.

---

## 15. Persistence and lifecycle management

### 15.1 Storage requirements

The system requires persistence for:

- Connector definitions.
- Connector drafts.
- Published versions.
- Metadata and ownership.
- Validation state.
- Definition checksums.
- Lifecycle history.

Connection credentials remain in Grafana's supported secure configuration mechanism.

### 15.2 Hackathon persistence strategy

The hackathon should avoid introducing a shared database service.

Use the following constrained approach:

- Maintain connector drafts in the Studio backend's temporary workspace.
- Embed a validated published connector snapshot in the Grafana data source's non-secret configuration.
- Export connector definitions as JSON or YAML.
- Keep credentials in `secureJsonData`.
- Resolve dashboard queries from the configured snapshot.

This allows the app and data source plugins to operate without assuming that they share process memory or local filesystem storage.

Temporary drafts may be lost on backend restart during the hackathon. Published data source configurations should persist through Grafana's normal supported configuration storage.

### 15.3 Production persistence strategy

Introduce an explicit registry abstraction.

```go
type ConnectorRegistry interface {
    GetVersion(
        ctx context.Context,
        orgID string,
        connectorID string,
        version string,
    ) (ConnectorDefinition, error)

    SaveDraft(
        ctx context.Context,
        orgID string,
        draft ConnectorDraft,
    ) error

    Publish(
        ctx context.Context,
        orgID string,
        connectorID string,
        version string,
    ) (PublishedConnector, error)
}
```

Potential implementations:

- A supported Grafana app resource storage mechanism.
- A dedicated registry service.
- A managed external database.
- An approved provisioning-backed registry.

The production storage mechanism must be selected based on supported Grafana deployment models, high availability and organizational requirements.

Local SQLite or arbitrary plugin-local files must not be assumed to provide durable shared state in multi-replica Grafana deployments.

### 15.4 Lifecycle states

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Validated
    Validated --> Draft
    Validated --> Published
    Published --> Deprecated
    Deprecated --> Retired
```

Published definitions remain immutable. Retirement must account for existing consumers.

### 15.5 Versioning

Use semantic versioning as an initial convention.

| Change                       | Suggested version |
| ---------------------------- | ----------------- |
| Documentation correction     | Patch             |
| Compatible execution fix     | Patch             |
| Add optional parameter       | Minor             |
| Add new capability           | Minor             |
| Remove required output field | Major             |
| Change existing field type   | Major             |
| Remove capability            | Major             |

Compatibility checks cannot rely on version numbers alone.

Each published definition should have a canonical checksum to detect unexpected changes.

### 15.6 Upgrade and rollback

Data source instances initially pin an explicit connector version.

Upgrades should be deliberate operations.

The runtime should not silently replace connector definitions used by existing dashboards or alert rules.

Rollback restores a previously valid connector snapshot or version reference.

---

## 16. Proposed application APIs

The following endpoints are conceptual contracts for the app plugin's backend resource handlers. They are not proposed Grafana core HTTP APIs.

| Method | Resource                              | Purpose                                  |
| ------ | ------------------------------------- | ---------------------------------------- |
| GET    | `/connectors`                         | List accessible connectors               |
| POST   | `/connectors`                         | Create connector draft                   |
| GET    | `/connectors/{id}`                    | Retrieve connector metadata              |
| PUT    | `/connectors/{id}/draft`              | Update draft                             |
| POST   | `/discovery/openapi`                  | Import and discover OpenAPI capabilities |
| POST   | `/connectors/{id}/validate`           | Validate definition                      |
| POST   | `/connectors/{id}/preview`            | Execute authorized preview               |
| POST   | `/connectors/{id}/publish`            | Publish immutable version                |
| GET    | `/connectors/{id}/versions`           | List versions                            |
| GET    | `/connectors/{id}/versions/{version}` | Retrieve definition                      |
| GET    | `/connectors/{id}/export`             | Export connector                         |
| POST   | `/connectors/import`                  | Import existing connector                |

Data source instance creation should use supported Grafana mechanisms under the current user's authorized identity.

The app plugin must not assume that it can impersonate an administrator or write directly to Grafana's internal database.

### 16.1 Example discovery request

```json
{
  "provider": "openapi",
  "source": {
    "type": "document",
    "content": "openapi: 3.0.3\n..."
  }
}
```

### 16.2 Example discovery response

```json
{
  "connectorDraft": {
    "name": "Order Management",
    "capabilities": [
      {
        "id": "listOrders",
        "name": "List orders",
        "type": "query",
        "supported": true,
        "provenance": "declared"
      }
    ]
  },
  "diagnostics": [
    {
      "severity": "warning",
      "message": "Pagination requires manual configuration."
    }
  ]
}
```

### 16.3 API requirements

- Authentication and authorization.
- Organization-level isolation.
- Request size limits.
- Stable error responses.
- Input schema validation.
- Optimistic concurrency for mutable drafts.
- Idempotent publication where feasible.
- Correlation identifiers.
- Secret redaction.
- Audit events for mutations.

---

## 17. Security architecture

Security must be treated as a foundational runtime requirement rather than an optional enterprise enhancement.

A generic HTTP execution engine creates a significant trust boundary because users can influence destinations, request parameters and response processing.

### 17.1 Threat model

| Threat                             | Potential impact                              |
| ---------------------------------- | --------------------------------------------- |
| SSRF                               | Access to internal services or cloud metadata |
| Credential leakage                 | Unauthorized external system access           |
| Cross-tenant access                | Exposure of another organization's data       |
| Malicious specifications           | Resource exhaustion or unsafe requests        |
| Parameter injection                | Unintended request destinations or operations |
| Redirect abuse                     | Credential forwarding to untrusted hosts      |
| Excessive pagination               | API abuse and denial of service               |
| Oversized responses                | Memory exhaustion                             |
| Unauthorized capability invocation | Access to restricted information              |
| Shared runtime regression          | Multiple connectors affected simultaneously   |
| Sensitive response recording       | Exposure of customer data                     |
| Malicious connector imports        | Unauthorized execution behaviour              |

### 17.2 Network security

The HTTP runtime must implement:

- Explicit destination validation.
- Scheme restrictions.
- Host allowlists or approved endpoint policies.
- DNS resolution checks where applicable.
- Protection against DNS rebinding.
- Redirect validation on every redirect.
- Blocking of cloud metadata endpoints by default.
- Restrictions on loopback and private network access unless explicitly authorized.
- TLS certificate validation.
- Prohibition of arbitrary user-controlled proxy configuration.
- Connection-specific egress restrictions where supported.

Enterprise private APIs are an intended use case. Private network access therefore requires an explicit supported policy or approved connectivity mechanism rather than a blanket bypass of SSRF protections.

The selected approach must integrate with applicable Grafana Cloud and self-managed deployment network policies.

### 17.3 Credential management

- Store credentials using supported Grafana secure configuration.
- Never include actual credentials in connector definitions.
- Never return decrypted credentials to the frontend.
- Resolve credentials only during backend execution.
- Redact sensitive headers and query parameters.
- Prevent credentials from being forwarded to unauthorized destinations.
- Support credential rotation without modifying connector definitions.
- Scope credentials to the configured connection.
- Avoid credential reuse across unrelated connections.

### 17.4 Authorization

Proposed logical permissions:

```text
connector.read
connector.create
connector.edit
connector.validate
connector.publish
connector.delete
connection.configure
capability.execute
execution.inspect
```

These are proposed application-level permissions, not existing Grafana RBAC action identifiers.

The MVP should use supported Grafana authorization primitives wherever possible.

The architecture must distinguish:

- Permission to edit a connector.
- Permission to configure credentials.
- Permission to preview against a connection.
- Permission to query a data source.
- Permission to publish a reusable definition.
- Permission to view execution diagnostics.

### 17.5 Multi-tenancy

Every registry operation and execution must be scoped to the current organization.

Any shared cache must include appropriate organization, connection, connector version and authorization boundaries.

Global caches must never expose data retrieved under one tenant's credentials to another tenant.

### 17.6 Specification safety

Imported definitions are untrusted input.

Controls include:

- Document size limits.
- Maximum schema nesting depth.
- Maximum reference resolution depth.
- Maximum number of operations.
- No uncontrolled external reference retrieval.
- Restricted expression evaluation.
- No executable scripts.
- Safe rendering of imported descriptions.
- Validation of URLs and parameter bindings.

### 17.7 Secure preview execution

Preview must not bypass production execution policies.

The preview handler must use the same runtime security controls, credential handling and network policy enforcement as ordinary data source queries.

Where draft definitions are allowed, previews should remain explicitly authorized and bounded.

### 17.8 Fail-closed behaviour

Execution should fail when:

- A connector definition cannot be validated.
- Authorization cannot be established.
- Credential resolution fails.
- A destination violates network policy.
- An operation is unsupported.
- Required output contracts cannot be satisfied.

The system must not silently weaken policies to make a query succeed.

---

## 18. Reliability and resource management

### 18.1 Execution limits

Initial proposed defaults:

| Limit                                      |     Proposed value |
| ------------------------------------------ | -----------------: |
| Execution timeout                          |         10 seconds |
| Maximum configurable timeout               |         60 seconds |
| Maximum requests per invocation            |                 10 |
| Maximum response bytes                     | 5 MiB per response |
| Maximum total response bytes               |             20 MiB |
| Maximum returned rows                      |             10,000 |
| Maximum redirects                          |                  3 |
| Maximum concurrent requests per invocation |                  4 |
| Maximum imported specification size        |              5 MiB |
| Maximum discovered operations              |                500 |

These are starting hypotheses, not measured production limits. They must be adjusted based on Grafana deployment constraints, benchmarks and security review.

### 18.2 Cancellation

All discovery, preview and query operations must propagate context cancellation.

Cancellation should terminate:

- Pending network requests.
- Pagination loops.
- Retry delays.
- Response processing where practical.
- Resource acquisition.

### 18.3 Concurrency

Use bounded concurrency.

Production implementation should consider limits at:

- Organization level.
- Connection level.
- Upstream host level.
- Invocation level.

Independent query targets may execute concurrently, subject to shared budgets.

### 18.4 Partial results

For the initial MVP, fail an operation when required output contracts are violated.

Future pagination and federation support may introduce explicitly marked partial results.

Partial data must not be presented as complete data, particularly in alert evaluations.

### 18.5 Caching

Caching is deferred from the hackathon unless required for the demonstration.

Future cache keys should account for:

- Organization.
- Connection UID.
- Connector version.
- Capability.
- Normalized parameters.
- Time range.
- Credential and authorization context where relevant.

Cache policies must prevent stale or unauthorized results from being silently reused.

### 18.6 High availability

The production design must support multiple Grafana replicas.

Requirements:

- No dependency on process-local mutable registry state.
- Deterministic definition resolution.
- Immutable published versions.
- Shared durable metadata.
- Safe concurrent draft updates.
- Horizontal runtime scaling.
- Consistent authorization across replicas.

---

## 19. Observability and auditability

Data Studio must itself be observable.

### 19.1 Metrics

Proposed metric families:

```text
studio_query_executions_total
studio_query_duration_seconds
studio_upstream_requests_total
studio_upstream_request_duration_seconds
studio_query_errors_total
studio_response_bytes
studio_rows_returned
studio_discovery_duration_seconds
studio_policy_denials_total
studio_execution_limit_exceeded_total
studio_active_executions
```

Labels should use bounded dimensions such as operation category, outcome and error class.

Avoid arbitrary URLs, raw query values, customer IDs and unbounded capability identifiers as metric labels.

### 19.2 Logging

Structured logs should include:

- Execution ID.
- Organization context where appropriate.
- Connector version.
- Operation identifier.
- Execution duration.
- Sanitized upstream status.
- Error category.
- Resource usage.

Credentials, raw authorization headers and response payloads must not be logged by default.

### 19.3 Tracing

Instrument execution phases using OpenTelemetry-compatible spans where supported.

```text
studio.execute
  ├── studio.resolve_definition
  ├── studio.validate_input
  ├── studio.authorize
  ├── studio.resolve_credentials
  ├── studio.http_request
  ├── studio.parse_response
  ├── studio.map_fields
  └── studio.generate_dataframe
```

### 19.4 Audit events

Record security-relevant lifecycle operations:

- Connector created.
- Definition imported.
- Draft updated.
- Connector published.
- Connector deprecated.
- Connection configured.
- Credential reference changed.
- Preview executed.
- Policy violation detected.

Audit records should contain metadata rather than sensitive payloads.

### 19.5 Execution inspector

The app may expose a sanitized execution summary.

```text
Execution: exec-1234
Connector: Order Management v1.0.0
Operation: listOrders
Status: Success
Duration: 184ms

Validate input        2ms
Resolve configuration 3ms
HTTP request        162ms
Parse response        7ms
Map fields            8ms
Create DataFrame      2ms

Requests: 1
Rows: 100
Response size: 24KB
```

Long-term persistence of execution records must have an explicit retention and access policy.

---

## 20. Repository structure

Proposed monorepo:

```text
grafana-data-studio/
├── README.md
├── AGENTS.md
├── CONTRIBUTING.md
├── LICENSE
├── Makefile
├── go.work
├── package.json
├── pnpm-workspace.yaml
│
├── apps/
│   ├── studio-app/
│   │   ├── src/
│   │   │   ├── pages/
│   │   │   ├── components/
│   │   │   ├── api/
│   │   │   ├── hooks/
│   │   │   └── plugin.json
│   │   └── pkg/
│   │       ├── plugin/
│   │       └── resources/
│   │
│   └── studio-datasource/
│       ├── src/
│       │   ├── ConfigEditor.tsx
│       │   ├── QueryEditor.tsx
│       │   ├── datasource.ts
│       │   ├── types.ts
│       │   └── plugin.json
│       └── pkg/
│           ├── plugin/
│           └── dataframe/
│
├── packages/
│   ├── connector-schema/
│   ├── schema-renderer/
│   ├── ui/
│   └── api-client/
│
├── runtime/
│   ├── definition/
│   ├── discovery/
│   │   └── openapi/
│   ├── execution/
│   ├── adapter/
│   │   └── http/
│   ├── auth/
│   ├── policy/
│   ├── response/
│   ├── pagination/
│   ├── observability/
│   └── registry/
│
├── schemas/
│   ├── connector.schema.json
│   ├── capability.schema.json
│   └── query.schema.json
│
├── examples/
│   ├── order-management/
│   ├── github/
│   └── second-demo-api/
│
├── test/
│   ├── fixtures/
│   ├── integration/
│   ├── contract/
│   ├── e2e/
│   └── security/
│
├── deploy/
│   ├── docker-compose.yaml
│   └── provisioning/
│
└── docs/
    ├── architecture.md
    ├── connector-specification.md
    ├── security.md
    ├── development.md
    ├── testing.md
    └── demo.md
```

### 20.1 Dependency rules

- The Go runtime must not depend on app plugin implementation details.
- The Go runtime should not depend on Grafana DataFrame types internally.
- Grafana-specific adapters may depend on the runtime.
- Frontend packages consume shared schemas.
- Discovery produces connector definitions but does not execute operations.
- Registry implementations do not resolve credentials.
- Security policies are enforced centrally by the execution runtime.

Avoid premature service decomposition. Package boundaries should precede deployment boundaries.

---

## 21. Testing strategy

### 21.1 Unit testing

Cover:

- Connector validation.
- OpenAPI parsing.
- Supported schema normalization.
- Parameter binding.
- URL construction.
- Authentication configuration.
- Response extraction.
- Type conversion.
- DataFrame mapping.
- Policy enforcement.
- Error classification.

### 21.2 Contract testing

Maintain fixtures for:

- Valid connector definitions.
- Invalid connector definitions.
- Supported OpenAPI constructs.
- Unsupported OpenAPI constructs.
- Valid and invalid API responses.
- Expected normalized output.
- Expected DataFrame contracts.

### 21.3 Integration testing

Use a deterministic local mock API.

Test:

- Successful authenticated retrieval.
- Invalid credentials.
- Invalid input parameters.
- HTTP error responses.
- Malformed JSON.
- Unexpected schema changes.
- Request cancellation.
- Timeout.
- Oversized responses.
- Disallowed destinations.

### 21.4 End-to-end testing

Use supported Grafana plugin testing tooling and browser automation.

Scenarios:

1. Install and enable Data Studio.
2. Import an OpenAPI specification.
3. Discover supported operations.
4. Customize a connector.
5. Publish or export a validated definition.
6. Create a standard Grafana data source.
7. Configure credentials.
8. Execute a query.
9. Render results in a dashboard panel.
10. Restart Grafana.
11. Verify published data source configuration remains usable.

### 21.5 Security testing

Mandatory test cases:

- SSRF attempts.
- Redirects to prohibited destinations.
- DNS resolution policy violations.
- Credential forwarding attempts.
- Invalid path parameter injection.
- Oversized specifications.
- Excessively nested schema references.
- Cross-organization access attempts.
- Unauthorized preview requests.
- Sensitive data leakage in diagnostics.
- Execution budget exhaustion.

### 21.6 Performance testing

Measure:

- OpenAPI import duration.
- Definition validation duration.
- Request construction overhead.
- Response mapping throughput.
- DataFrame conversion overhead.
- Concurrent execution behaviour.
- Memory usage for bounded large responses.

Performance comparisons should separate upstream network latency from runtime overhead.

---

## 22. Development and deployment

### 22.1 Local development environment

Provide a Docker Compose-based environment containing:

- Grafana.
- Data Studio app plugin.
- Studio data source plugin.
- Mock order management API.
- Second mock API.
- Provisioned demonstration dashboards.

Development setup should require minimal manual configuration.

### 22.2 Continuous integration

Required checks:

- Go formatting.
- Go linting.
- Go unit tests.
- Go race tests where applicable.
- TypeScript type checking.
- Frontend linting.
- Frontend unit tests.
- Connector schema validation.
- Integration tests.
- Plugin builds.
- End-to-end tests.
- Dependency and vulnerability scanning.

### 22.3 Plugin distribution

Development builds may use supported local plugin development mechanisms.

Production distribution requires compliance with Grafana's applicable plugin packaging, signing and deployment requirements.

Unsigned development builds must not be treated as the production deployment model.

---

## 23. Hackathon scope

### 23.1 Objective

Demonstrate that a user can create multiple working Grafana data source instances from different API specifications using a single installed generic plugin implementation.

### 23.2 Required capabilities

- App plugin shell.
- Connector creation wizard.
- OpenAPI document import.
- Supported GET operation discovery.
- Connector definition generation.
- Parameter schema extraction.
- Manual response mapping.
- Generic HTTP runtime.
- Bearer token or API key authentication.
- Generated query editor.
- Backend DataFrame execution.
- Standard Grafana data source instance.
- Query preview.
- Connector export.
- Two end-to-end demonstration APIs.

### 23.3 Stretch goals

- Basic pagination.
- Persistent connector registry.
- Connector version management UI.
- Template variable support.
- Alerting demonstration.
- Execution trace visualization.
- Read-only MCP capability export.
- AI-assisted response mapping.

### 23.4 Explicitly deferred

- Federated query execution.
- Composite data sources.
- Semantic graphs.
- Write operations.
- Workflow automation.
- Streaming.
- Marketplace.
- Distributed registry.
- Arbitrary scripting.
- Complete OpenAPI feature coverage.

---

## 24. Implementation plan

Assumption: four engineers and a three-day hackathon.

### Day 1 — Establish the vertical slice

- [ ] Initialize the monorepo and Grafana development environment.
- [ ] Create app plugin skeleton.
- [ ] Create generic backend data source plugin skeleton.
- [ ] Agree on connector specification v0.1.
- [ ] Create manually authored connector fixture.
- [ ] Implement schema validation.
- [ ] Implement generic HTTP GET execution.
- [ ] Implement basic credential resolution.
- [ ] Implement JSON response mapping.
- [ ] Return a valid DataFrame from `QueryData`.
- [ ] Render the result in a standard Grafana panel.

**Exit criterion:** One manually defined connector executes successfully through Grafana.

### Day 2 — Authoring and discovery

- [ ] Implement OpenAPI import.
- [ ] Extract supported operations and parameters.
- [ ] Generate connector drafts.
- [ ] Implement capability selection.
- [ ] Implement editable response mappings.
- [ ] Build schema-driven configuration editor.
- [ ] Build schema-driven query editor.
- [ ] Implement connection health checks.
- [ ] Implement connector preview.
- [ ] Integrate connector snapshots into data source configuration.

**Exit criterion:** A user creates and queries a data source through the Studio workflow without modifying plugin code.

### Day 3 — Integration, validation and demonstration

- [ ] Import a second, structurally different API.
- [ ] Verify both connectors use the same plugin binary.
- [ ] Demonstrate runtime capability changes.
- [ ] Implement essential security and execution limit tests.
- [ ] Improve error handling.
- [ ] Add connector export.
- [ ] Add execution diagnostics.
- [ ] Prepare provisioned demonstration dashboards.
- [ ] Document installation and demo instructions.
- [ ] Rehearse the presentation.

**Exit criterion:** Two independently configured data sources work end-to-end without connector-specific compilation.

### 24.1 Suggested team allocation

| Engineer   | Ownership                                                       |
| ---------- | --------------------------------------------------------------- |
| Engineer 1 | Connector specification, discovery and validation               |
| Engineer 2 | Go runtime, HTTP execution, authentication and response mapping |
| Engineer 3 | App plugin, connector builder and schema-driven UI              |
| Engineer 4 | Data source integration, DataFrames, testing and demonstration  |

The estimates depend on familiarity with the plugin SDK and availability of suitable scaffolding. The first end-to-end query is the critical path.

---

## 25. Acceptance criteria

### 25.1 Functional

- [ ] Data Studio runs as a Grafana app plugin.
- [ ] A generic Studio data source plugin is installed.
- [ ] Users can import a supported OpenAPI document.
- [ ] Supported read operations are discovered automatically.
- [ ] Unsupported operations are identified and excluded.
- [ ] Users can select and customize capabilities.
- [ ] Users can configure a response mapping.
- [ ] A valid connector definition can be exported.
- [ ] Users can configure a Grafana data source from a connector definition.
- [ ] Connection credentials are stored securely.
- [ ] The query editor is generated from capability schemas.
- [ ] Backend execution validates invocation parameters.
- [ ] The runtime successfully executes an authenticated API query.
- [ ] The runtime returns a valid Grafana DataFrame.
- [ ] Results can be visualized in a normal Grafana dashboard.
- [ ] A second connector works using the same plugin binary.
- [ ] Published data source configuration survives Grafana restart.

### 25.2 Security

- [ ] No arbitrary executable code is accepted.
- [ ] Write operations are disabled.
- [ ] Credentials are not included in connector definitions.
- [ ] Credentials are not exposed in frontend responses.
- [ ] Disallowed network destinations are rejected.
- [ ] Requests enforce timeouts and response size limits.
- [ ] Input parameters are validated in the backend.
- [ ] Imported documents are bounded and validated.
- [ ] Sensitive information is redacted from diagnostics.

### 25.3 Developer experience

- [ ] Local development is documented.
- [ ] Example connector definitions are included.
- [ ] Core runtime behaviour has unit tests.
- [ ] The demonstration uses a repeatable test environment.
- [ ] Architecture and security limitations are documented.

---

## 26. Demonstration plan

### Scenario 1 — Internal order management integration

Import an OpenAPI specification for an order management API.

Discover:

- List orders.
- Retrieve order.
- Order statistics.

Select operations, configure mappings and create the data source.

Open a Grafana dashboard and visualize failed orders.

Demonstrate that the dashboard author only selects meaningful parameters rather than configuring HTTP requests.

### Scenario 2 — A completely different API

Import a second API specification, such as an engineering deployment API.

Discover operations with different parameters and response structures.

Generate its query editor and execute a successful query.

Show both data sources in Grafana Connections.

Emphasize that both instances use the same plugin binary.

### Scenario 3 — Runtime evolution

Add a new supported operation to a connector definition.

Validate the updated definition and create a new version or snapshot.

Update the relevant data source instance.

Demonstrate that the new query operation becomes available without recompiling the plugin.

### Closing message

We have not built another data source plugin for another external system.

We have built a mechanism that enables Grafana users to create their own data sources.

---

## 27. Success metrics and ROI

### 27.1 Engineering hypothesis

Suitable API integrations could require significantly less implementation effort when common execution and presentation concerns are centralized.

Proposed validation targets:

| Metric                              | Target                                          |
| ----------------------------------- | ----------------------------------------------- |
| Time to first query                 | Under 10 minutes for a supported simple API     |
| Connector development effort        | At least 50% lower than the comparable baseline |
| Connector-specific frontend code    | Zero for supported basic operations             |
| Connector-specific backend code     | Zero for supported basic operations             |
| Supported operation import coverage | At least 80% on selected representative APIs    |
| Standard dashboard compatibility    | No dashboard modifications required             |
| Runtime overhead                    | Below an agreed benchmark threshold             |
| Security requirements               | All mandatory tests pass                        |

These are experiment targets, not established outcomes.

### 27.2 Baseline comparison

Compare three integration approaches:

1. Dedicated data source plugin.
2. Existing generic data source configuration using Infinity.
3. Data Studio declarative connector.

Measure:

- Initial setup effort.
- Implementation effort.
- Query authoring effort.
- Maintenance effort.
- Number of reusable operations.
- Time required to adapt to upstream API changes.
- Usability for downstream dashboard authors.

The comparison with Infinity is particularly important. Data Studio must demonstrate value beyond existing generic HTTP querying.

### 27.3 Illustrative engineering ROI

Assume:

| Assumption                                                 |                Value |
| ---------------------------------------------------------- | -------------------: |
| New API integrations per year                              |                   15 |
| Existing API integrations                                  |                   30 |
| Eligible integrations                                      |                  60% |
| Traditional implementation effort                          |  20 engineering days |
| Declarative implementation effort                          |   5 engineering days |
| Annual maintenance saved per eligible existing integration |   4 engineering days |
| Fully loaded engineering day cost                          |                 £800 |
| Initial platform development                               | 160 engineering days |
| Annual platform maintenance                                |  40 engineering days |

Annual development savings:

```text
15 × 60% × (20 − 5) × £800 = £108,000
```

Annual maintenance savings:

```text
30 × 60% × 4 × £800 = £57,600
```

Annual net engineering benefit:

```text
£108,000 + £57,600 − £32,000 = £133,600
```

Initial investment:

```text
160 × £800 = £128,000
```

Illustrative payback:

```text
£128,000 / £133,600 × 12 = 11.5 months
```

This model assumes steady-state adoption and excludes migration costs, infrastructure costs, adoption ramp, commercial contribution and discounting.

Released engineering capacity does not necessarily translate into cash savings.

Actual Grafana Labs financial and engineering data must be obtained before using this model for an investment decision.

### 27.4 Potential commercial benefits

- Faster customer onboarding.
- Reduced integration-related sales blockers.
- Support for private enterprise APIs.
- Lower professional services effort.
- Expanded integration coverage.
- Improved partner contribution model.
- Reusable data capabilities for AI consumers.
- Reduced maintenance duplication.

Commercial value must be validated through customer feedback and internal portfolio data.

---

## 28. Risks and mitigations

| Risk                                 | Impact   | Mitigation                                                                  |
| ------------------------------------ | -------- | --------------------------------------------------------------------------- |
| Overlap with Infinity                | High     | Benchmark against existing workflows and establish clear product boundaries |
| Internal roadmap overlap             | High     | Review with relevant Grafana teams                                          |
| Excessive scope                      | High     | Restrict hackathon to connector creation and read execution                 |
| Incomplete OpenAPI specifications    | High     | Support manual enrichment and clear diagnostics                             |
| Shared runtime defects               | High     | Contract tests, versioning and staged releases                              |
| SSRF                                 | Critical | Central network policy enforcement                                          |
| Credential exposure                  | Critical | Secure configuration and backend-only resolution                            |
| Cross-tenant access                  | Critical | Organization-scoped storage and execution                                   |
| Unsupported specialized integrations | Medium   | Provide explicit capability limits and future adapters                      |
| Registry persistence complexity      | High     | Use connector snapshots for hackathon; validate durable registry separately |
| Plugin packaging constraints         | Medium   | Test the target Grafana distribution early                                  |
| Enterprise plugin cannibalization    | High     | Differentiate supported and certified integrations                          |
| Low customer adoption                | High     | Validate with representative customers and solutions engineers              |
| Query performance overhead           | Medium   | Benchmark runtime overhead independently of upstream latency                |

---

## 29. Future roadmap

### Phase 1 — Runtime connectors

- OpenAPI discovery.
- Declarative connectors.
- Dynamic query editors.
- Generic HTTP execution.
- Standard Grafana integration.

### Phase 2 — Production connector lifecycle

- Durable connector registry.
- Version management.
- Contract testing.
- Response replay.
- Connector provisioning.
- Improved authentication.
- Pagination.
- Resource discovery.
- Execution observability.

### Phase 3 — Universal capability catalog

- Discovery of existing data source capabilities.
- Searchable organizational catalog.
- Reusable named queries.
- Capability documentation.
- Ownership and lineage.
- Semantic metadata.

### Phase 4 — Composite data sources

- Backend execution pipelines.
- Cross-data-source joins.
- Reusable functions.
- Virtual datasets.
- Typed data products.
- Query execution planning.

Example:

```mermaid
flowchart TB
    P[Prometheus] --> E[Composite execution pipeline]
    G[GitHub] --> E
    K[Kubernetes] --> E
    E --> D[DeploymentHealth virtual data source]
    D --> A[Dashboards]
    D --> B[Alerting]
    D --> C[AI agents]
```

### Phase 5 — Agent-native capabilities

- MCP discovery adapters.
- Permission-aware tool exposure.
- Grafana Assistant integration.
- Typed agent-facing operations.
- AI-assisted connector authoring.
- Deterministic execution of generated definitions.

### Phase 6 — Actions and events

- Controlled write operations.
- Event subscriptions.
- Approval policies.
- Operational workflows.
- Remediation and verification.

These phases are optional extensions. Progression must depend on measured value from earlier phases.

---

## 30. Open architectural questions

The following decisions require further investigation before production implementation:

1. Which Grafana versions and deployment environments should be supported?
2. What is the supported packaging mechanism for the app and generic data source plugins?
3. Should the connector registry become a standalone service or use supported Grafana resource storage?
4. Can the app create and configure data source instances through supported APIs without introducing elevated credentials?
5. How should secure preview execution work before a data source instance exists?
6. Which existing runtime components can be reused without introducing inappropriate dependencies?
7. Which JSON extraction and schema validation libraries should be selected?
8. Which OpenAPI subset provides the best coverage-to-complexity ratio?
9. How should connector definitions be provisioned and synchronized across environments?
10. What authorization model should apply to connector editing, publication and execution?
11. How should scheduled alert execution resolve identity and credentials?
12. How should private network access integrate with Grafana Cloud and self-managed environments?
13. What compatibility guarantees should connector versions provide?
14. How should existing Grafana plugins expose discoverable capabilities in the future?
15. What is the commercial boundary between self-authored connectors and certified enterprise integrations?

The most important questions for the hackathon are plugin packaging, configuration persistence, secure credential access and the end-to-end backend query path.

---

## 31. Architecture decision records

| ADR     | Decision                                                               | Status   |
| ------- | ---------------------------------------------------------------------- | -------- |
| ADR-001 | App plugin and generic data source plugin architecture                 | Proposed |
| ADR-002 | Declarative connector definitions instead of generated executable code | Proposed |
| ADR-003 | Grafana-independent Go execution runtime                               | Proposed |
| ADR-004 | JSON Schema-driven input validation and UI                             | Proposed |
| ADR-005 | OpenAPI as the initial discovery provider                              | Proposed |
| ADR-006 | Backend-only external API execution                                    | Proposed |
| ADR-007 | Standard Grafana data source instances                                 | Proposed |
| ADR-008 | Embedded published snapshots for hackathon persistence                 | Proposed |
| ADR-009 | Immutable published connector versions                                 | Proposed |
| ADR-010 | Read-oriented operations only                                          | Proposed |
| ADR-011 | No Grafana core modifications for the MVP                              | Proposed |
| ADR-012 | Explicit network, authorization and execution policies                 | Proposed |

---

## 32. Definition of done

The hackathon is successful when a user can:

1. Open Grafana Data Studio.
2. Import a supported API specification.
3. Discover and select supported capabilities.
4. Configure a response mapping.
5. Generate a connector definition.
6. Configure a standard Grafana data source instance.
7. Execute a real backend query.
8. Visualize the results in an ordinary Grafana dashboard.
9. Repeat the process with a different API without recompiling the plugin.

Everything else is secondary.

---

## 33. Conclusion

Grafana Data Studio proposes a new integration abstraction built on top of Grafana's existing plugin architecture.

Instead of developing and maintaining a dedicated plugin for every external system, Grafana can provide a generic execution runtime and a development environment for declarative connectors.

The initial value is straightforward:

- Faster integration development.
- Reduced repetitive engineering work.
- Simpler query authoring.
- Greater integration coverage.
- Better reuse of integration knowledge.

The longer-term opportunity is to turn Grafana data sources into discoverable, composable and reusable capabilities for dashboards, alerts, applications, workflows and AI agents.

**Grafana democratized data visualization. Data Studio aims to democratize data integration.**

**One runtime. Unlimited connectors.**

**Define once. Consume everywhere.**
