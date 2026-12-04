# Connector specification (`studio.grafana.io/v1alpha1`)

A connector is a declarative description of a read-only HTTP API. JSON is the canonical
form; YAML is accepted and converted. The Go validator in `pkg/runtime/spec` is
authoritative; [`schemas/connector.schema.json`](../schemas/connector.schema.json) gives
editors completion and structural checks.

```yaml
# yaml-language-server: $schema=../../schemas/connector.schema.json
apiVersion: studio.grafana.io/v1alpha1
kind: Connector
metadata:
  id: order-management          # lower case, digits, hyphens; immutable
  name: Order Management
  version: 1.0.0                # set when published
connection:
  protocol: http
  configuration:                # settings each data source fills in
    type: object
    required: [baseURL]
    properties:
      baseURL: { type: string, format: uri, title: Base URL, default: https://api.example.com }
  authentication:
    type: bearer                # none | bearer | apiKey | basic
    credentialRef: apiToken     # names a secret below
  secrets:
    - { name: apiToken, title: API token, required: true }
  healthCheck:
    capability: listOrders      # or: path: /health
capabilities:
  - id: listOrders              # stable: stored in saved queries
    name: List orders
    type: query                 # query | resource (lookups)
    inputSchema:
      type: object
      properties:
        status: { type: string, enum: [completed, failed, pending] }
        limit:  { type: integer, minimum: 1, maximum: 500, default: 100 }
    execution:
      protocol: http
      method: GET               # the only method
      path: /orders
      queryParameters:
        status: { from: input.status }
        limit:  { from: input.limit }
        since:  { from: context.timeRange.from }
    output:
      format: table             # table | timeseries
      extraction: { type: jsonpath, expression: "$.orders[*]" }
      fields:
        - { name: order_id,   source: $.id,         type: string }
        - { name: created_at, source: $.created_at, type: time, format: rfc3339 }
        - { name: amount,     source: $.amount,     type: float64, unit: currencyUSD }
    policy: { readOnly: true, timeout: 10s, maxRows: 10000 }
```

Complete examples: [`examples/order-management`](../examples/order-management) and
[`examples/deployments`](../examples/deployments).

## Rules

### Metadata

| Field | Rule |
| --- | --- |
| `id` | `^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$`, unique per organization, immutable |
| `version` | Semantic version, assigned on publish and increasing |
| `name` | Required |

### Connection

* `configuration` is a restricted JSON Schema object. `baseURL` is always present and
  required. Requests may only go to the base URL's host and to `allowedHosts`.
* `authentication` refers to secrets by name only:
  * `bearer` uses `credentialRef`, with an optional `prefix` (default `Bearer`);
  * `apiKey` uses `credentialRef` and a `header`;
  * `basic` uses `usernameRef` and `passwordRef`;
  * `oauth2ClientCredentials` obtains access tokens with the OAuth 2.0 client credentials
    grant: `tokenURL` (an absolute URL, or a path such as `/oauth/token` relative to the
    base URL), `clientIdRef`, `clientSecretRef`, optional `scopes` and `audience`, and
    `clientAuthentication` (`basic`, the default, or `body`). Tokens are cached per client
    and refreshed shortly before they expire, or once after the API answers `401`.
* Secret names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`. Values live only in the data
  source's encrypted `secureJsonData`.
* `rateLimit: {requestsPerSecond, burst}` is a client-side limit for each configured
  connection (data source). Requests wait for capacity; one that could not be sent before
  the deadline fails with `rate_limit`. A data source can set a lower rate.
* `healthCheck` runs a capability with its defaults, or sends a `GET` to a path. A
  capability check also verifies credentials; a path check only verifies them if that
  endpoint requires authentication.

### Capabilities

| Part | Rule |
| --- | --- |
| `id` | `^[A-Za-z][A-Za-z0-9_.-]{0,127}$`, unique |
| `type` | `query` returns data for panels; `resource` is a lookup used by `x-options` and variables |
| `inputSchema` | Object schema of parameters: `string`, `integer`, `number`, `boolean`, or `array` of those, with `enum`, `minimum`/`maximum`, `minLength`/`maxLength`, `pattern`, `format`, `default`, `required`. `x-options: {capability, valueField, labelField, parameters}` fills a dropdown from a lookup capability. `parameters` maps the lookup's parameters to sibling parameters (for example `{team: team}`), so the dropdown narrows as they change; empty values are not sent |
| `execution.method` | `GET` only; `policy.readOnly` must be `true` |
| `execution.path` | Starts with `/`; `{name}` placeholders need a `pathParameters` binding. Values are path-escaped; `.`, `..` and empty values are rejected |
| Bindings | `{from: input.<param>}`, `{from: connection.<setting>}`, `{from: context.timeRange.<from\|to\|fromMs\|toMs\|fromUnix\|toUnix>}` or `{value: <constant>}`. Secrets are never reachable from bindings |
| `headers` | Forbidden: `Authorization`, `Proxy-Authorization`, `Cookie`, `Host`, `Content-Length`, `Transfer-Encoding`, `Connection`, `Upgrade`, `TE`, `Trailer`, `Keep-Alive`, `Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `X-Grafana-Id`, `X-Grafana-Org-Id`, and any `Proxy-*` or `Sec-*` header |
| `pagination` | `page`, `offset` or `cursor` (with `cursorPath`), `size`, `sizeParam`, `maxPages`; bounded by `maxRequests` |
| `output.extraction` | JSONPath to the records, for example `$[*]` or `$.data.items[*]` |
| `output.fields` | `name`, `source` (JSONPath relative to the record), `type` (`string`, `boolean`, `int64`, `float64`, `time`), optional `format` for times (`rfc3339`, `unix`, `unixms`, or a Go layout), `unit`, `nullable` |
| `output.format` | `timeseries` requires a time field; rows are sorted by it |
| `deprecated` | `{message, replacement}`: shown in the query editor |
| `disabled` | Kept in the definition but not offered or executable |
| `policy.retry.maxRetries` | 0–3 (default 2). Connection errors and HTTP 429, 502, 503 and 504 are retried with jittered exponential backoff, or after `Retry-After` when it is at most 30 s. Retries never extend the deadline |
| `policy.cacheTTL` | Go duration, at most `5m`. Data source queries reuse identical results for this long. The cache key covers the data source, connector version, capability, parameters, settings, limits and secrets, and the time range when a binding reads `context.*`. Previews and health checks are never cached |
| `examples` | `{name, parameters}` pairs, offered on the editor's Test tab |

### Limits

| Limit | Default | Maximum |
| --- | --- | --- |
| Timeout per execution | 10 s | 60 s |
| Rows | 10,000 | 100,000 |
| Response size (each response) | 5 MiB | 20 MiB |
| Requests per execution (pagination) | 10 | 50 |
| Retries per request | 2 | 3 |
| Cache duration | none | 5 min (512 entries, 50,000 rows per plugin process) |
| Rate limit | none | 1,000 requests/s, burst 100 |
| Capabilities / fields per output | – | 500 / 500 |
| Specification size | – | 5 MiB |

Data sources may tighten the timeout, row and rate limits. They cannot loosen them.

## Type conversion

Conversion is deterministic. A value that cannot be converted is an error (category
`contract`) naming the field, unless the field is `nullable` and the value is missing or
`null`. Numbers are decoded without loss of precision (`json.Number`). Arrays and objects
in a `string` field are serialized as JSON. If the row limit truncates a result, a notice
is attached to the frame.

## Error categories

Every failure has one category: `configuration`, `validation`, `authentication`,
`authorization`, `network_policy`, `transport`, `timeout`, `canceled`, `rate_limit`,
`upstream`, `parsing`, `contract`, `resource_limit` or `internal`. Upstream and network
problems are reported to Grafana as downstream errors; configuration and validation
problems as plugin errors.

## Compatibility

`v1alpha1` may change. Saved queries store only `{operation, parameters}`, so a new
connector version keeps them valid as long as capability IDs and parameter names remain.
The query editor reports parameters that a new version no longer supports, and unknown or
deprecated operations.

**Rediscovery** (**Overview → API changes**) compares a connector with a newer version of
its API document. Removed operations, removed or retyped parameters, newly required
parameters and retyped fields are reported as breaking, because they invalidate saved
queries. Publish such changes as a new major version; existing data sources keep the
version they pinned until they upgrade.

## Protocols and explain plans

`execution.protocol` selects a protocol adapter. `http` is the only one. Each adapter
executes requests and explains them: **Test → Explain** (`POST
/connectors/{id}/explain`) shows the URL, headers with credentials replaced by
`[credential]`, authentication, pagination, limits, caching and whether the network
policy allows the URL, without sending anything and without secrets.
