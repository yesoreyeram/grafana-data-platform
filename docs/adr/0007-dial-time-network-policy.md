# 0007. Network policy enforced at dial time

* Status: Accepted
* Date: 2026-12-04

## Context

Connectors let users choose URLs that Grafana's server will call, which is a
server-side request forgery risk: cloud metadata endpoints, internal services and
DNS-rebinding tricks. Checking the hostname before the request is not enough, because
the name can resolve differently at connection time and redirects can move the request.

## Decision

`policy.Network` validates the URL (scheme, credentials, port) and then checks every
resolved IP address inside the transport's `DialContext`, right before connecting.
Private, loopback, link-local, multicast and metadata addresses are denied unless the
operator allows them (`allow_private_networks`, `allowed_private_hosts`). Plain HTTP is
denied unless `allow_http` is set. Redirects are re-checked and drop credentials when
they change host. All HTTP goes through `execution.Executor`.

## Consequences

* DNS rebinding and redirect chains cannot reach denied addresses.
* Policy is operator-controlled, not connector-controlled.
* Development setups (the demo's `mockapi`) need explicit allowances in `grafana.ini`.
* Adding an HTTP client outside the executor would bypass the policy; contributors must
  not.
