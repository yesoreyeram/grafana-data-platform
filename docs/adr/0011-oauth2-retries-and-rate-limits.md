# 0011. OAuth 2.0 client credentials, retries and rate limits

* Status: Accepted
* Date: 2026-12-04

## Context

Many APIs issue only short-lived tokens through OAuth 2.0 (FR-106, FR-107). Dashboards
also amplify load: a panel refresh fans out to every query, and transient failures (a
`503` during a deploy, a `429`) fail whole dashboards (FR-171, FR-172).

## Decision

**Authentication providers.** Each authentication type is a provider behind one
`Authenticator` interface (FR-109). A provider applies credentials to each request
attempt and can invalidate cached credentials.

**OAuth 2.0 client credentials** (`oauth2ClientCredentials`):

* The token URL is absolute or relative to the base URL, and is checked by the network
  policy at dial time. Token requests never follow redirects.
* Client credentials are sent with HTTP Basic (form-encoded, RFC 6749 §2.3.1) or in the
  form body.
* Tokens are cached in the executor, keyed by a SHA-256 hash of the endpoint, client,
  secret and scopes, and refreshed shortly before expiry (10% of the lifetime, at most
  30 s early). Concurrent executions share one token request.
* After a `401` from the API, a cached token is discarded and the request is retried once
  with a new token.
* Only registered OAuth error codes are surfaced; descriptions may echo input and are
  dropped.

The token request is the only `POST` the runtime sends. It does not change upstream data,
so it is compatible with [ADR 0005](0005-read-only-execution.md).

**Retries.** Connection errors and HTTP 429, 502, 503 and 504 are retried (default 2,
maximum 3, configurable per capability). Backoff is exponential with jitter, from 200 ms
up to 5 s. A `Retry-After` of at most 30 s is honored. A retry that would not fit within
the execution deadline is not attempted. Network policy denials, timeouts and other
errors are final.

**Rate limits.** A connector can declare `connection.rateLimit` (requests per second and
burst). Each data source has its own token bucket per upstream host; previews share one per organization and connector.
A data source can lower the rate. Requests wait for capacity, and fail with `rate_limit`
if they could not be sent before the deadline.

## Consequences

* APIs with OAuth client credentials work without a separate token proxy.
* Tokens and buckets are per plugin process. With several Grafana instances, each fetches
  its own tokens and enforces its own rate, so the effective rate is the configured rate
  times the number of instances.
* Retries can delay a failing query by up to the deadline. They are capped and logged at
  `debug`, and counted in the execution stats.
* Authorization code flows, token exchange and mutual TLS (FR-111, FR-112) need user
  interaction or certificate handling and remain out of scope.
