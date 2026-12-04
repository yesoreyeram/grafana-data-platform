# Security

Data Studio lets organization Editors describe HTTP requests that the Grafana server
then sends. That is a server-side request capability, so the design starts from
the threats below and enforces controls in the Go runtime. The browser is never
trusted.

## Threat model

| Threat | Control |
| --- | --- |
| **SSRF** to internal services, cloud metadata or the Grafana host | Network policy checked before the request **and at dial time** for every resolved address, so DNS rebinding is ineffective. Private, loopback, link-local, CGNAT, NAT64 and benchmark ranges are denied unless the operator allows them. Metadata endpoints (`169.254.169.254`, `169.254.170.2`, `100.100.100.200`, `fd00:ec2::254`) are always denied, even for allowlisted hosts. Only `https` (and `http` if allowed) schemes. Proxies from the environment are ignored. |
| Requests to hosts the connector did not declare | Requests are limited to the base URL's host plus the connector's `allowedHosts`, and every redirect target is checked against that list. |
| **Credential leakage** through redirects | At most 3 redirects. Each target is checked against the policy and the allowed hosts. Cross-origin redirects drop `Authorization` and every header except `Accept` and `User-Agent`. |
| Secrets exposed to the browser, logs or definitions | Secrets live only in Grafana's encrypted `secureJsonData` and are referenced by name. Bindings cannot read secrets, and the frontend never receives them. Preview secrets are sent with one request and not stored. Logs and audit events contain metadata only (actor, connector, version). |
| Header injection and spoofing | Header names are validated. Security-relevant headers (`Authorization`, `Cookie`, `Host`, `X-Forwarded-*`, `X-Grafana-*`, `Proxy-*`, `Sec-*`, hop-by-hop headers) cannot be set by connectors. Header and credential values containing CR, LF or NUL are rejected. |
| Path traversal and injection through parameters | Path parameters are escaped. `.`, `..` and empty values are rejected. Query parameters are encoded by the URL builder. Expressions are a closed set (`input.*`, `connection.*`, `context.timeRange.*`): no code is evaluated. |
| Writes against upstream systems | Only `GET` is executable, and `policy.readOnly: true` is required. Discovery excludes every other method and says why. |
| Resource exhaustion | Execution timeout (default 10 s, maximum 60 s), response size (default 5 MiB, maximum 20 MiB per response), rows (default 10,000, maximum 100,000), requests per execution (default 10, maximum 50), at most 4 parallel queries per request, bounded specification size and depth, and bounded `$ref` resolution. JSON numbers are decoded without float conversion. |
| Malicious specifications | Strict decoding rejects unknown fields, YAML aliases and merge keys (no "billion laughs"), and oversized documents. Discovery never fetches external `$ref`s. Parsers are fuzzed (`make fuzz`). |
| Tampered data source definitions | Each data source stores the connector's checksum. A snapshot that doesn't match is refused (fail closed) until a version is selected again. |
| Privilege escalation | Caller identity and role come from Grafana's plugin context, never from request data. Viewers read; Editors create, edit, discover and test; Admins publish, change lifecycle and delete. Data sources are created through Grafana's own API with the signed-in user's permissions. |
| Lookup abuse | The data source `options` endpoint runs only capabilities declared as an `x-options` source by some parameter. |
| Cross-organization access | The registry is partitioned by organization, resolved from the request namespace. |

## Operator network policy

Configured per plugin in `grafana.ini` (Grafana passes each key to the plugin as
`GF_PLUGIN_<KEY>`). Configure **both** plugins: the app runs previews and the data source
runs queries.

```ini
[plugin.yesoreyeram-datastudio-app]
allow_http = false                  ; allow plain-HTTP APIs
allow_private_networks = false      ; allow every private/loopback address (not recommended)
allowed_private_hosts =             ; comma-separated host or host:port, *.suffix allowed

[plugin.yesoreyeram-datastudio-datasource]
allow_http = false
allow_private_networks = false
allowed_private_hosts =
```

Prefer `allowed_private_hosts` to `allow_private_networks`: it lets named internal APIs
through while keeping everything else, including the Grafana host itself, unreachable.
Both plugins log the effective policy on start.

## Frontend dependencies

`pnpm audit` reports advisories in `react-router` and `i18next`, which reach the
dependency tree through `@grafana/ui` and `@grafana/i18n`. Both are webpack externals
(`.config/bundler/externals.ts`): Grafana supplies them at runtime, and the plugin bundle
doesn't include them. Upgrading Grafana resolves them. CI reports the audit without
failing the build for this reason. New findings in bundled packages should be fixed.

## Reporting

Please report vulnerabilities privately through GitHub security advisories on this
repository rather than in public issues.
