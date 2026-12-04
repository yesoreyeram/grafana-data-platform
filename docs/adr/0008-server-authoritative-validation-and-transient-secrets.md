# 0008. The Go runtime validates; test secrets are transient

* Status: Accepted
* Date: 2026-12-04

## Context

The editor validates as the user types, and the **Test** tab needs credentials to call
the real API before anything is published.

## Decision

* The Go runtime is the only authority. Every write to the registry, every publish and
  every execution validates on the server. The TypeScript validator mirrors the rules
  for feedback only.
* Secrets entered in the **Test** tab live in browser memory, are sent with the preview
  request, used for that execution and discarded. They are never written to the
  registry, logs, audit events or responses. Persistent secrets exist only in the data
  source's `secureJsonData`.
* Binding expressions cannot read secrets; authentication is applied by the runtime.

## Consequences

* A crafted API call cannot store an invalid definition or skip limits.
* Users re-enter test credentials after a reload, which is deliberate.
* Two validators must stay aligned. Unit tests on both sides cover the same rules, and
  the server wins if they disagree.
