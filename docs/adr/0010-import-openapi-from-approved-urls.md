# 0010. Import OpenAPI documents from approved URLs

* Status: Accepted
* Date: 2026-12-04
* Supersedes: [ADR 0009](0009-no-remote-openapi-fetch.md)

## Context

[ADR 0009](0009-no-remote-openapi-fetch.md) deferred URL import (FR-047) because it adds
a server-side request path. Many APIs publish their document at a stable URL, and
copying it by hand is error-prone and loses provenance.

## Decision

The app can download an OpenAPI document from a URL when an administrator has approved it
in `discovery_allowed_urls`, a list of URL prefixes. Without the setting, URL import is
off. A prefix that ends in `/` covers everything below it; any other entry matches one URL
exactly. Scheme and host must match exactly.

The download:

* sends no credentials, cookies or Grafana headers;
* goes through the dial-time network policy ([ADR 0007](0007-dial-time-network-policy.md));
* follows at most 3 redirects, each of which must also be approved;
* rejects paths containing `..` or encoded dots;
* is limited to 5 MiB and 15 seconds.

The URL is recorded as the draft's `discovery.source`. Only Editors can import, and each
import is audited.

## Consequences

* Administrators decide which document sources exist; users cannot point Grafana at
  arbitrary hosts.
* Documents behind authentication cannot be imported this way; users paste or upload them.
* Rediscovery from the same URL (FR-051) becomes possible later without new security
  controls.
