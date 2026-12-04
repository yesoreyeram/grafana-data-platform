# Demo walkthrough

About ten minutes from an OpenAPI document to a dashboard. Start the environment with
`make up` and open <http://localhost:3000/a/yesoreyeram-datastudio-app>.

The demo APIs run in Docker as `mockapi`:

| API | Base URL (from Grafana) | Credential |
| --- | --- | --- |
| Order Management | `http://mockapi:8081` | Bearer token `orders-demo-token`, or OAuth 2.0 client `orders-demo-client` / `orders-demo-secret` at `/oauth/token` |
| Deployment Tracker | `http://mockapi:8082/v1` | `X-API-Key: deploy-demo-key` |

Their data is deterministic and relative to the current time, so time series always have
recent points.

## 1. Discover

**Connectors → New connector → From OpenAPI**, then choose **Order Management**.

* Discovery lists every operation. *Create order* (`POST`) and *Cancel order* (`DELETE`)
  are excluded and say why: execution is read-only.
* The bearer security scheme maps to bearer authentication with an `apiToken` secret.
* Notes point out a paginated-looking operation and that `/health` is used as the health
  check.

Select operations and choose **Create draft**.

The demo also approves the documents' URLs, so **Import from URL** with
`http://mockapi:8082/openapi.json` discovers the deployment API the same way. Any other URL
is refused.

## 2. Refine

In the editor:

* **Capabilities → List orders**: parameters (status, region, limit), their bindings to
  query parameters, the JSONPath to the records and the typed fields.
* **Connection**: authentication, secrets and the health check. Switch the health check
  to **Run a capability → List orders** so it verifies the token.
* **Connection → Authentication**: optionally switch to **OAuth 2.0 client credentials**
  with token URL `/oauth/token`. The Test tab then asks for the client ID and secret, and
  the runtime fetches and caches tokens.
* **Connection → Rate limit**: for example 5 requests per second.
* **Definition**: the same connector as YAML. Edits here are validated before they apply.

Save the draft. Diagnostics update as you type, and the header shows when the connector
is valid.

## 3. Test

**Test** tab: enter `orders-demo-token` and run **List orders**. Then try:

* a wrong token, which fails with category `authentication`;
* **Orders over time**, which switches to the chart and plots completed, failed and
  pending orders per hour for the selected time range;
* **Request**, which shows the execution ID and the timing of each phase;
* **Save as example** after a successful run, then use the example button to fill the
  parameters again;
* **Explain**, which shows the request that would be sent, with the token replaced by
  `[credential]`, without sending it (it works before you enter the token).

The token is used for the test only and never saved.

## 4. Publish

**Publish** tab: the checklist confirms the draft is saved and valid. Publish `1.0.0`. The
version is immutable and gets a `sha256` checksum.

## 5. Use it

Choose **Create data source**, enter the token, and create it. Grafana opens the data
source settings: the connector is pinned at v1.0.0, and **Save & test** runs the health
check.

* **Explore** (in Data Studio) shows the generated query editor with a visualization.
* Build a panel: pick the data source, choose **Order statistics**, set *Group by* to
  `region`, and use a bar chart.
* In the query editor, switch to **JSON** to see and edit the query as
  `{operation, parameters}`.
* The provisioned **Deployments (demo)** data source has dependent dropdowns: in **List
  deployments**, choose a *Team*, and the *Service* dropdown offers only that team's
  services.
* **Overview → API changes** compares the connector with a newer copy of its OpenAPI
  document (**Compare with a file**, or a URL when URL import is enabled), lists breaking
  changes and can add new operations to the draft, disabled.
* Change the connector, publish `1.1.0`, and the data source settings offer **Upgrade to
  v1.1.0** (and later **Roll back**).

## 6. The provisioned dashboard

**Dashboards → Data Studio → Data Studio demo** uses two provisioned data sources. Its
*Service* variable is filled by the deployment connector's `listServices` lookup
capability, and the deployment panels filter by it.

## 7. Health

**Connections → Check health** runs every data source's health check and marks each one
healthy or failing, with the reason.

## 8. Audit

**Activity** lists who created, edited, published and deprecated what, and when.
