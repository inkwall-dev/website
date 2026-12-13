---
title: Roadmap
description: What each release ships, from v0.1.0 to v0.7.0, and what v1.0.0 brings.
order: 11
---

Each release is a [milestone on GitHub](https://github.com/inkwall-dev/inkwall/milestones), with
its issues.

## v0.1.0: the first release

- **Engine**: OWASP Coraza with the Core Rule Set v4; reverse proxy, Traefik ForwardAuth and the
  `/v1/check` API; detect and block modes, explicit failure behaviour; `inkwallctl test` and
  `bench`.
- **Operator**: `WAFPolicy` and rule set CRDs validated when saved; signed, versioned policy bundles
  pushed to every engine; the engine injected into Traefik's pods; `Ingress` routes wired;
  `Accepted` → `Programmed` → `Enforced` → `Ready` status.
- **Resilience**: engines keep enforcing without the operator, and start from the cluster's bundle;
  proxy pods can't start without the engine while a policy blocks; uninstall unwires the routes
  first.
- **Release**: images for amd64 and arm64, a Helm chart on GHCR and binaries, all signed, with SBOM
  and provenance.

## v0.1.1 to v0.1.3

Three security releases. 0.1.1 also brought most of the v0.2.0 work forward
([release post](/blog/inkwall-v0-1-2/)):

- Traefik `IngressRoute` targets, not only `Ingress`.
- [Rotating the bundle signing key](/docs/key-rotation/) without dropping a request.
- [`inkwallctl test`](/docs/testing-rules/) against `WAFPolicy` objects or a
  cluster's bundle, for CI.
- Unwiring with a finalizer: when a policy is deleted, when injection is turned off, or when no
  Traefik pod would get the engine.
- The operator side of an optional [control plane](/docs/control-plane/): enrollment, a read-only
  GitOps mirror, Managed mode, and security events forwarded with a disk buffer.
- The ForwardAuth middleware caps the engine's answer (`maxResponseBodySize`); guides for
  [GitOps](/docs/gitops/) and the [client IP](/docs/client-ip/) behind a load balancer.
- Fixes for [GHSA-p4pw-j2x6-qhvj](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-p4pw-j2x6-qhvj)
  and [GHSA-jq3g-jfmx-62m4](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-jq3g-jfmx-62m4)
  (0.1.1, 0.1.2), and
  [GHSA-9x6c-5v2m-835r](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-9x6c-5v2m-835r)
  (0.1.3).

## v0.2.0: hardening

The rest of the milestone ([release post](/blog/inkwall-v0-2-0/)):

- Bundles past 900 KiB compressed split into chunk Secrets, up to 7.2 MiB.
- An operator that holds up with many policies and engines: each bundle encoded once for every
  engine, and engine streams kept alive while a send waits. A scale test with fake engines measures
  it, up to 5,000 policies and 500 engines ([How it works](/docs/how-it-works/)).
- [What Traefik does when the engine is unreachable](/docs/operations/), measured, tested and
  documented: a 500, in every mode.
- A restarted engine enforces its cached bundle from its first request (the fix for
  GHSA-9x6c-5v2m-835r, also in 0.1.3).
- Nightly fuzzing of the request, bundle and event parsers; an upgrade test from the last release;
  a faster end-to-end CI.
- Docs: an index, a glossary, guides for [testing policies](/docs/testing-rules/) and the
  standalone proxy, and a writing pass over the guides and design documents.

## v0.2.1, v0.2.2 and v0.1.4, v0.1.5

Security releases:
[GHSA-r78f-635q-r8w2](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-r78f-635q-r8w2)
(0.2.1, 0.1.4), security events lost when a batch of large events exceeded a message limit; and
[GHSA-r5cq-6vq5-q8qg](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-r5cq-6vq5-q8qg)
(0.2.2, 0.1.5), a pod with a proxy's labels in any namespace could read the policy bundle and
connect as an engine. Proxy pods are now recognised only in the proxy namespaces,
`injection.proxyNamespaces`.

## v0.3.0: Gateway API

The milestone ([release post](/blog/inkwall-v0-3-0/)):

- Gateway API `HTTPRoute` targets, with Traefik's Gateway API provider (an `ExtensionRef` filter to
  the ForwardAuth middleware) and with Envoy Gateway (the engine called over `ext_proc`), down to
  one rule with `sectionName`.
- Proxy discovery behind one integration interface: `InkwallConfig.status.proxies`, and a
  `ClusterRole` per integration, disabled on its own when its permissions are missing.
- Engine request counts and latency per policy, sent to the optional control plane.
- An operator that holds up with thousands of policies: statuses written only when they change
  (a bundle reconcile at 5,000 policies and 500 engines went from 12 s to 0.4 s), proxy pods cached
  per integration, and `GOMEMLIMIT` set from its memory limit.
- `inkwallctl`: [migrating from ingress-nginx](/docs/migrating-from-ingress-nginx/) ModSecurity
  annotations to `WAFPolicy`, also onto the `HTTPRoute` or `IngressRoute` objects replacing the
  Ingresses, and testing policies that target `IngressRoute` and `HTTPRoute` objects.

## v0.3.2: WebSockets through Envoy

A fix-only patch release ([release post](/blog/inkwall-v0-3-2/)): WebSocket handshakes through
Envoy Gateway are decided on their headers and upgrade, instead of being held until a timeout
(`Block`) or logged as oversized (`Detect`). The messages after the upgrade aren't inspected.

## v0.3.1: gRPC calls and honest status

A patch release ([release post](/blog/inkwall-v0-3-1/)):

- [gRPC](/docs/grpc/) calls are no longer denied: their path, query and metadata are inspected,
  their messages not yet.
- Status never claims protection that isn't there: policies report a suspended cluster
  (`Suspended`) and a bundle too large to publish (`BundleTooLarge`), and Envoy Gateway routes
  aren't `Programmed` while the operator can't raise Envoy's buffer limit for them.
- Suspending works when the bundle is too large; `helm uninstall` leaves nothing behind; a
  `version` command in `inkwallctl`, `inkwall-engine` and `inkwall-operator`.

## v0.4.0: more proxies, responses, gRPC and WebSockets

The milestone ([release post](/blog/inkwall-v0-4-0/)):

- [Istio](/docs/proxies/): the `HTTPRoute` routes of its Gateways, and its
  `VirtualService` routes through its ingress gateways, over the same `ext_proc` adapter as Envoy
  Gateway.
- HAProxy, through an SPOE agent (`inkwall-engine spoe`), and the HAProxy Kubernetes Ingress
  Controller wired by the operator, `Programmed` only once a probe has proven the filter on every
  pod.
- Raw Envoy: an Envoy you configure yourself calls the engine's `ext_proc` adapter.
- Response inspection through Envoy Gateway, for data leaks ([Policies](/docs/policies/)).
- [gRPC](/docs/grpc/): the text in the messages, opt-in; a gRPC status on a denial; gRPC-Web text.
- WebSocket: handshake rules (allowed origins, required headers) through every proxy, and the
  messages inspected by the engine's own reverse proxy ([Proxies](/docs/proxies/)).
- Status says when an engine is too old for a policy's fields (`EnginesOutdated`).

## v0.4.1, v0.3.3 and v0.2.3: security fixes

Security releases for the 0.4, 0.3 and 0.2 lines ([release post](/blog/inkwall-v0-4-1-and-v0-3-3/)):

- [GHSA-xw38-cv4f-qp3p](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-xw38-cv4f-qp3p)
  (high, all three): a rule set could use SecLang operators that run a program (`@inspectFile`) or make
  a DNS query (`@rbl`) in the shared engine. Both are now rejected, and never run.
- [GHSA-5hq9-fpvm-jrpq](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-5hq9-fpvm-jrpq)
  (medium, 0.4.1): through ext_proc, the response to a request asking for a WebSocket upgrade
  skipped response inspection when the upstream answered with an ordinary response.
- [GHSA-3rgj-wvpm-3rrp](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-3rgj-wvpm-3rrp)
  (low, all three): path exclusions applied to ambiguous request paths that a backend may route outside
  the excluded prefix.
- [GHSA-rjqr-wjvm-f27f](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-rjqr-wjvm-f27f)
  (low, 0.4.1 and 0.3.3): the standalone proxy inspected headers that it then didn't forward.

0.4.1 and 0.3.3 also set the engine's Go memory limit from its container's, and keep only the inspected part of
a large body through ext_proc.

## v0.5.0: tuning, visibility and scale

The milestone ([release post](/blog/inkwall-v0-5-0/)), enhancements to what 0.4.0 shipped:

- Tuning on the policy: the Core Rule Set's own settings (`crs`: allowed methods and content
  types, detection paranoia, outbound threshold), exclusions for a cookie, a header or an argument
  name, and IP allow and deny lists (`WAFIPList`) ([Policies](/docs/policies/)).
- `inkwallctl tune` suggests exclusions from detect mode's events, and `inkwallctl test --suite`
  runs a file of cases with JUnit output ([Testing rules](/docs/testing-rules/)).
- Responses through Istio, and in `Detect` mode the responses of flagged requests; Istio routes
  proven by the operator's probe before `Programmed`.
- An opt-in automatic engine rollout, and the client IP behind an HTTP load balancer
  ([Client IP](/docs/client-ip/)).
- `body.grpc: Deny`, and gRPC, rule reloading and connection limits in the standalone proxy
  ([gRPC](/docs/grpc/)).
- Seeing what happens ([Monitoring](/docs/monitoring/)): where a rule matched, in events and
  `inkwallctl test`; `inkwallctl status`; the cluster's state on the `InkwallConfig`; policy
  condition metrics and Events; a monitoring kit with alerts and a dashboard; health checks for
  Argo CD and Flux; redacted event snippets; one denial response, with `X-Request-Id`, everywhere.
- Less memory and more scale: the Core Rule Set compiled once for every paranoia level, threshold
  and body limit; the wiring controller in the scale test, up to 5,000 VirtualServices.
- The chart: a values schema, private registries, NetworkPolicies, Helm 4.
- Tested harder: the CRS suite through every adapter, an adapter parity test, upgrades through more
  proxies, nightly release qualification, stress and failure-mode runs; a supply chain that refuses
  a tag without green CI and verifies what it published.

## v0.5.1: security fixes

A security release for 0.5 ([release post](/blog/inkwall-v0-5-1/)):

- [GHSA-839p-9ccr-29jj](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-839p-9ccr-29jj)
  (low): through Envoy Gateway, Istio and raw Envoy, a request carrying a valid operator probe
  header passed uninspected and unlogged on routes whose policies are in `Detect` mode. The engine
  now inspects it like any other.
- Built with Go 1.27.4, for [GO-2026-6859](https://pkg.go.dev/vuln/GO-2026-6859) in `net/http`.

## v0.5.2: an HAProxy security fix

A security release for 0.5 ([release post](/blog/inkwall-v0-5-2/)):

- [GHSA-4w3f-28c3-cc6g](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-4w3f-28c3-cc6g)
  (low): through HAProxy with `tune.bufsize` raised above the engine's frame size, a request too
  large for one SPOE frame passed uninspected when a `Block`-mode policy failed open. It is now
  handled as oversized, as `body.onOversize` says (413 in `Block` mode).

## v0.5.4 and v0.4.3: security fixes

Security releases for the 0.5 and 0.4 lines, with the same fixes as v0.6.0
([release post](/blog/inkwall-v0-5-4-and-v0-4-3/)). 0.3 left support with v0.6.0 and isn't
patched:

- [GHSA-c52q-5h8m-279w](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-c52q-5h8m-279w)
  (high): in bundle mode, a path with dot segments, encoded characters or repeated slashes could
  select a weaker policy than the route it reached. Every path form is now inspected with its
  policy, and the strictest verdict wins.
- [GHSA-r2m3-77h9-hq8v](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-r2m3-77h9-hq8v)
  (high): on a shared proxy fleet, a namespace's `WAFPolicy` could weaken or freeze another
  namespace's protection.
- [GHSA-9rmr-w4mp-34f3](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-9rmr-w4mp-34f3)
  (high): the standalone proxy forwarded non-WebSocket upgrades such as `h2c`. It and HAProxy now
  forward only WebSocket upgrades.
- [GHSA-6vg9-25gh-3327](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-6vg9-25gh-3327)
  (medium): response inspection skipped bodies by media type, `Range` and `Content-Encoding` list.
- [GHSA-m6qq-cj2f-9h75](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-m6qq-cj2f-9h75)
  (medium): gRPC message fields with control characters weren't inspected, and, in 0.5, some
  event snippets weren't redacted.
- [GHSA-pjxq-6323-wcr3](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-pjxq-6323-wcr3)
  (medium): `inkwallctl migrate ingress-nginx` could produce a broader exclusion than the source
  rules.

## v0.6.0: responses everywhere they can go, assistants, and the battle test

The [milestone](https://github.com/inkwall-dev/inkwall/milestone/18), the release Inkwall is
announced with ([release post](/blog/inkwall-v0-6-0/)):

- Responses through the HAProxy Kubernetes Ingress Controller and an HAProxy you configure
  ([#469](https://github.com/inkwall-dev/inkwall/issues/469),
  [#470](https://github.com/inkwall-dev/inkwall/issues/470)) and through the standalone proxy;
  streamed responses (Server-Sent Events, gRPC) inspected event by event through Envoy
  ([#323](https://github.com/inkwall-dev/inkwall/issues/323)). Not through Traefik, whose
  ForwardAuth never sees a response ([Proxies](/docs/proxies/)).
- gRPC streams inspected per message
  ([#315](https://github.com/inkwall-dev/inkwall/issues/315)), and the server's messages and status
  message ([#317](https://github.com/inkwall-dev/inkwall/issues/317)) ([gRPC](/docs/grpc/)).
- Status that proves it: the operator's probe proves responses
  ([#595](https://github.com/inkwall-dev/inkwall/issues/595)), and `Detect`-mode Istio routes by
  the engine's probe receipts ([#475](https://github.com/inkwall-dev/inkwall/issues/475)).
- `inkwallctl explain`, for a denied request or a policy that isn't `Ready`
  ([#438](https://github.com/inkwall-dev/inkwall/issues/438)), and a read-only MCP server for AI
  assistants ([#439](https://github.com/inkwall-dev/inkwall/issues/439)), from a design
  ([#437](https://github.com/inkwall-dev/inkwall/issues/437)) ([Monitoring](/docs/monitoring/)).
- Rule sets loaded before the Core Rule Set
  ([#423](https://github.com/inkwall-dev/inkwall/issues/423)); the operator's metrics over HTTPS
  ([#430](https://github.com/inkwall-dev/inkwall/issues/430)); HAProxy bodies and responses past
  an SPOE frame handled as oversized ([#336](https://github.com/inkwall-dev/inkwall/issues/336));
  `WAFIPList` in Managed mode ([#577](https://github.com/inkwall-dev/inkwall/issues/577)); the Go
  memory limit from the container's cgroup
  ([#537](https://github.com/inkwall-dev/inkwall/issues/537)).
- Traefik's added latency down from about 8 ms to 1.3 ms at p50
  ([#625](https://github.com/inkwall-dev/inkwall/issues/625)).
- The battle test ([#600](https://github.com/inkwall-dev/inkwall/issues/600)): a soak of every
  proxy with chaos, the false positives of an application's recorded traffic per paranoia level,
  and the latency each proxy adds ([How it works](/docs/how-it-works/#measured)).

## v0.6.1: fixes from the scan after v0.6.0

A patch release ([milestone](https://github.com/inkwall-dev/inkwall/milestone/24)), after the
docs, security and battle-test scan that followed v0.6.0:

- [GHSA-r678-m82v-mwxw](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-r678-m82v-mwxw)
  (medium): Traefik before v3.7 forwards `Upgrade: h2c`, so requests sent on an upgraded
  connection reach an app that accepts h2c uninspected. Upgrade Traefik to v3.7 or later; a
  policy whose routes such a Traefik serves now says so in its `Programmed` message.
- `Enforced` waits for every engine of raw Envoy and the standalone proxy, including one that is
  reconnecting or cut off from the operator.
- A rule set ending in an open `chain` is refused; a panic on one proxy connection no longer stops
  the engine; the first event of an SSE stream that starts with a byte order mark is inspected.

## v0.6.2 to v0.6.4, with v0.5.5 to v0.5.7 and v0.4.4 to v0.4.6: security fixes

Patch releases for every supported minor version
([v0.6.2](https://github.com/inkwall-dev/inkwall/milestone/26),
[v0.6.3](https://github.com/inkwall-dev/inkwall/milestone/27),
[v0.6.4](https://github.com/inkwall-dev/inkwall/milestone/28)), each fix in all three:

- [GHSA-78c8-6gh2-87hw](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-78c8-6gh2-87hw)
  (medium, 0.6.2, 0.5.5, 0.4.4): with `body.grpcMessages: Inspect`, gRPC fields encoded as groups
  weren't read. They are read like nested messages.
- [GHSA-4v7q-753g-p98h](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-4v7q-753g-p98h)
  (high, 0.6.3, 0.5.6, 0.4.5): a policy the webhook accepted but the engine couldn't compile made
  engines refuse the whole bundle, stopping every other tenant's changes. Such a policy is now left
  out, with `InvalidSpec` or `RuleSetsIncompatible` in its status.
- [GHSA-w6pv-4769-xr6f](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-w6pv-4769-xr6f)
  (high, same releases): deeply nested protobuf groups took CPU growing with the square of their
  depth, outside the evaluation timeout. They are read in linear time, inside the deadline.
- [GHSA-vg43-8vv5-x822](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-vg43-8vv5-x822)
  (medium, same releases): a gRPC field whose bytes also parse as a nested message had its own text
  left unchecked. Its whole text is checked too.
- [GHSA-9wfh-2m97-vrr5](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-9wfh-2m97-vrr5)
  (high, 0.6.4, 0.5.7, 0.4.6): a tenant could push the bundle over its size limit, so no tenant's
  changes reached the engines. The operator now holds back only the largest shares' changes
  (`spec.bundle.namespaceShare`), keeps room for cluster rule sets (`spec.bundle.clusterReserve`),
  and publishes the rest.

## v0.7.0: the first release to run in production

The [milestone](https://github.com/inkwall-dev/inkwall/milestone/25) is the release to start
running Inkwall in production with: the features a production deployment needs, and everything
left open after v0.6.1. It was tagged once its
[release gate](https://github.com/inkwall-dev/inkwall/issues/727) passed: a 24-hour soak with
chaos, false positives measured on more applications, a security review of everything new, and
upgrades and rollback tested for every proxy.

- **[Rate limits](/docs/rate-limits/)** in policies, answered with `429` and `Retry-After` through
  every proxy ([#705](https://github.com/inkwall-dev/inkwall/issues/705)).
- **[Geo blocking](/docs/geo-blocking/)**: allow or deny clients by country, with a country
  database you mount or MaxMind's `geoipupdate`
  ([#724](https://github.com/inkwall-dev/inkwall/issues/724)).
- **[SIEM export](/docs/siem-export/)**: security events to Splunk, Elastic, Loki, Datadog,
  Sentinel or an OpenTelemetry Collector, without the control plane
  ([#723](https://github.com/inkwall-dev/inkwall/issues/723)).
- **[Denial responses](/docs/denial-responses/)** per policy: an HTML page or a JSON document, with
  the request ID ([#725](https://github.com/inkwall-dev/inkwall/issues/725)).
- **An [audit log](/docs/audit-log/)** of who changed which policy, rule set, IP list or
  `InkwallConfig`, and when ([#726](https://github.com/inkwall-dev/inkwall/issues/726)).
- **[LLM APIs](/docs/llm-apis/)**: checks on what clients send to OpenAI-compatible and Anthropic
  endpoints, and rate limits weighted by tokens
  ([#277](https://github.com/inkwall-dev/inkwall/issues/277)).
- **[gRPC messages read with their schema](/docs/grpc/#messages-with-their-schema)**
  ([#316](https://github.com/inkwall-dev/inkwall/issues/316)).
- **Status you can trust everywhere**: Envoy Gateway's routes proven by the operator's probe, like
  Istio's and HAProxy's ([#604](https://github.com/inkwall-dev/inkwall/issues/604)), and HAProxy
  telling a response body cut short from a whole one
  ([#559](https://github.com/inkwall-dev/inkwall/issues/559)).
- **The API reviewed before v1**: CRS settings under `ruleSets[].crs`, references shaped for v1,
  defaults in the API, and an [API compatibility](/docs/api-compatibility/) policy
  ([#708](https://github.com/inkwall-dev/inkwall/issues/708)).
- **Easier to adopt**: a [production checklist](/docs/production/)
  ([#709](https://github.com/inkwall-dev/inkwall/issues/709)), and
  `inkwallctl migrate ingress-nginx` placing rules that ran before the CRS in a `BeforeCRS` rule
  set ([#554](https://github.com/inkwall-dev/inkwall/issues/554)).
- Every fix of v0.6.2 to v0.6.4, above.

## v1.0.0: a stable API, next

The [milestone](https://github.com/inkwall-dev/inkwall/milestone/3) promotes the API: the CRDs
out of `v1alpha1` into `v1`, with a conversion webhook for `WAFPolicy`, a preflight that lists
objects still using deprecated fields, and the compatibility promise of
[API compatibility](/docs/api-compatibility/) made binding
([#64](https://github.com/inkwall-dev/inkwall/issues/64),
[#286](https://github.com/inkwall-dev/inkwall/issues/286)). Kubernetes 1.31 becomes the floor
([#720](https://github.com/inkwall-dev/inkwall/issues/720)), for validation ratcheting.

## Later

- WebSocket messages through Envoy (Envoy Gateway, Istio, raw Envoy), which needs a change in
  Envoy's `ext_proc` ([#313](https://github.com/inkwall-dev/inkwall/issues/313)).

Nothing else is scheduled after v1.0.0 yet.

ingress-nginx is not planned: it is retired upstream. For its users, Inkwall's answer is
migration: `inkwallctl migrate ingress-nginx` turns its ModSecurity annotations into policies, see
[Migrating from ingress-nginx](/docs/migrating-from-ingress-nginx/).
