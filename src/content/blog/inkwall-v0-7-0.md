---
title: "Inkwall 0.7.0: the first release to run in production"
description: Inkwall 0.7.0 is the release to start running Inkwall in production with. Rate limits, LLM token limits, geo blocking, custom denial responses, an audit log, SIEM export, gRPC schemas and a production checklist, the security fixes since 0.6.1, and what we measured.
date: 2026-12-13
author: The Inkwall team
---

Inkwall 0.7.0 is out. It is the first release we mean you to run in production: it adds what a
production deployment asks for (limits, country rules, your own denial pages, an audit trail,
events in your SIEM) and a [checklist](/docs/production/) of what to set and check before your
traffic depends on it. It was tagged only once its
[release gate](https://github.com/inkwall-dev/inkwall/issues/727) passed: a 24-hour soak with
chaos, false positives measured on more applications, a security review of everything new, and
upgrades and rollback tested for every proxy.

The API is still `v1alpha1`. 0.7.0 reviewed it so that v1.0.0, next, can promote it as it is; the
[API compatibility](/docs/api-compatibility/) page says what may still change until then, and how
you'll hear about it.

## What's new

- **[Rate limits](/docs/rate-limits/).** A policy's `rateLimits` cap how many requests a client
  sends to its routes, by client IP or by a header such as an API key, answered with `429` and
  `Retry-After` through every proxy. Each engine counts on its own, so the page explains what a
  limit means with several proxy replicas.
- **[LLM APIs](/docs/llm-apis/).** `spec.llm` checks what clients send to OpenAI-compatible and
  Anthropic endpoints: the models, the prompt's size, the output tokens asked for, the roles and
  the tools. A rate limit can be charged in tokens instead of requests (`cost: LLMTokens`), with
  images, references and streams counted. The page also says what a WAF can't do for an LLM.
- **[Geo blocking](/docs/geo-blocking/).** Deny clients by country, or let only some countries in,
  from a country database you mount or MaxMind's `geoipupdate` beside the operator. The operator
  compiles it into a table and sends it to the engines; they never fetch anything.
- **[Denial responses](/docs/denial-responses/).** An HTML page or a JSON document of your own for
  denied clients, per policy or for the cluster, with the request ID in it.
- **[Audit log](/docs/audit-log/).** Every create, update and delete of a policy, rule set, IP list
  or `InkwallConfig` is a line in the operator's log: who, when, and what changed.
- **[SIEM export](/docs/siem-export/).** Security events to Splunk, Elastic, Loki, Datadog,
  Sentinel or an OpenTelemetry Collector, from every operator replica, buffered on disk while a
  sink is down, without the control plane.
- **[gRPC schemas](/docs/grpc/#messages-with-their-schema).** Give a policy the descriptor set of
  your `.proto` files, and the engine reads each message field by its type and names it by its path
  (`ARGS:user.name`), instead of guessing at binary protobuf.
- **Status you can trust everywhere.** The operator's probe now proves Envoy Gateway's routes,
  requests and responses, as it does Istio's and HAProxy's, and HAProxy tells a response body cut
  short from a whole one. The HAProxy Kubernetes Ingress Controller 3.4 is wired with its `Backend`
  resource.
- **Easier to adopt.** The [production checklist](/docs/production/), and
  `inkwallctl migrate ingress-nginx` keeping the rules ModSecurity ran before the Core Rule Set in a
  `BeforeCRS` rule set, in their order.

## Security fixes since 0.6.1

Four advisories were fixed after 0.6.1, each in the three supported minor versions:

| Advisory | Severity | Fixed in |
|---|---|---|
| [GHSA-4v7q-753g-p98h](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-4v7q-753g-p98h) | high | 0.6.3, 0.5.6, 0.4.5 |
| [GHSA-w6pv-4769-xr6f](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-w6pv-4769-xr6f) | high | 0.6.3, 0.5.6, 0.4.5 |
| [GHSA-vg43-8vv5-x822](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-vg43-8vv5-x822) | medium | 0.6.3, 0.5.6, 0.4.5 |
| [GHSA-9wfh-2m97-vrr5](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-9wfh-2m97-vrr5) | high | 0.6.4, 0.5.7, 0.4.6 |

- **GHSA-4v7q:** a policy that the admission webhook accepted but the engine couldn't compile made
  engines refuse the whole bundle, so other tenants' policy changes stopped reaching them. The
  operator now checks every policy the way the engine compiles it, and leaves out one that doesn't
  compile, with `InvalidSpec` or `RuleSetsIncompatible` in its status.
- **GHSA-w6pv:** with `body.grpcMessages: Inspect`, deeply nested protobuf groups took CPU that
  grew with the square of their depth, outside the evaluation timeout. Groups are now read in
  linear time, inside the evaluation slots and deadline.
- **GHSA-vg43:** with `body.grpcMessages: Inspect`, a field whose bytes also parse as a nested
  message had its own text left unchecked. Its whole text is now checked too.
- **GHSA-9wfh:** a tenant with large policies or rule sets could push the bundle over its size
  limit, so that no tenant's changes reached the engines. The operator now holds back only the
  changes of the namespaces with the largest share of the bundle (`spec.bundle.namespaceShare`, 25%
  by default), keeps 10% of the limit for cluster rule sets such as the CRS
  (`spec.bundle.clusterReserve`), and publishes everyone else's changes.

GHSA-4v7q and GHSA-9wfh matter where people you don't fully trust can create `WAFPolicy` or
`WAFRuleSet` objects; GHSA-w6pv and GHSA-vg43 only where a policy inspects gRPC messages. 0.6.2,
0.5.5 and 0.4.4 had fixed one more, in the same code:
[GHSA-78c8-6gh2-87hw](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-78c8-6gh2-87hw)
(medium), gRPC fields encoded as groups that weren't read. 0.7.0 has every one of these fixes.

## False positives

What a default policy denies of a real application's traffic, nothing excluded: the built-in Core
Rule Set in `Block` mode, `inkwallctl test --har` on recorded traffic, where every denial is a false
positive. 0.6.0 measured Juice Shop alone; 0.7.0 adds three applications:

| Application | Requests | Paranoia level 1 | Paranoia level 2 |
|---|---|---|---|
| Juice Shop | 560 | 4.11% | 8.21% |
| Gitea | 335 | 15.22% | 27.16% |
| WordPress | 762 | 2.1% | 3.94% |
| Directus | 147 | 14.29% | 40.14% |

The traffic is each application's users and scripts, with free text, code and JSON that are hard
on a WAF. At level 1, most of the denials are one rule, 911100: the CRS allows only GET, HEAD, POST
and OPTIONS, so a REST API's `PUT`, `PATCH` and `DELETE` are denied, 14 to 15% of the requests of
Gitea and Directus. List the methods your API serves in the policy's `crs.allowedMethods`, and
`inkwallctl tune` suggests exclusions for the rest. Your application will differ: start in `Detect`
mode, or replay a HAR file of your own traffic.

## Latency

What inspecting adds through each proxy, measured on 0.7.0-rc.1 with `make kind-response-load`: a
kind cluster of one node (Kubernetes v1.34.11) on a 12-thread laptop (Intel Core i7-1255U, 15 GiB),
one replica of each proxy, and 8 closed-loop clients on the host for 20 s after a 3 s warm-up, each
sending `GET` for an nginx HTML page of about 1 KB or 15 KB, through each proxy with a `Block`-mode
policy, against the same proxy without one (the standalone proxy: against the app directly). Added
p50 / p99:

| Proxy | Requests inspected, 1 KB | 15 KB | Responses inspected too, 1 KB | 15 KB |
|---|---|---|---|---|
| Traefik | +4.57 / +11.38 ms | +5.81 / +13.32 ms | n/a (no responses) | n/a |
| Envoy Gateway | +4.54 / +9.67 ms | +5.92 / +15.28 ms | +9.30 / +19.20 ms | +38.16 / +52.59 ms |
| Istio | +7.97 / +17.86 ms | +7.16 / +14.29 ms | +11.03 / +19.36 ms | +40.32 / +60.41 ms |
| HAProxy | +2.75 / +7.17 ms | +2.89 / +7.14 ms | +5.76 / +13.22 ms | +36.19 / +50.60 ms |
| Raw Envoy | +4.21 / +10.27 ms | +4.35 / +9.91 ms | +7.73 / +15.63 ms | +37.85 / +52.92 ms |
| `inkwall-engine proxy` | +2.70 / +6.22 ms | +2.81 / +6.85 ms | +5.05 / +10.35 ms | +35.72 / +49.48 ms |

Inspecting requests adds about 3 to 8 ms at p50, depending on the proxy, and each engine peaked at
99 to 110 MiB. These are higher than the figures we published for 0.6.0; the difference comes from
the measurement, not the release. v0.6.4, measured the same way on the same day, matched
0.7.0-rc.1 through Envoy Gateway, requests inspected: +4.29 / +9.38 ms against +4.38 / +9.24 ms
on the 1 KB page, and +4.37 / +9.24 ms against +4.56 / +9.03 ms on the 15 KB page. The method and
the table are on [How it works](/docs/how-it-works/#measured). A laptop running kind isn't a
production cluster: take the table as an order of magnitude, and measure on your own nodes.
Inspecting a response reads its body before the client gets any of it, so turn it on only for the
routes that can leak, and raise the policy's `timeout` with `responses.maxBytes`.

## The 24-hour soak

0.7.0-rc.2 ran for 24 hours on one kind cluster with every proxy: Traefik, Envoy Gateway, Istio,
the HAProxy Kubernetes Ingress Controller, raw Envoy and the standalone proxy, each taking 5
requests a second, one in five an attack. Every 15 minutes something failed: the operator, an
engine, a proxy pod, the API server, or the bundle distribution, cut off and restarted. A policy
edit about every 9 minutes was checked by a canary: the moment its status claimed protection, an
attack was sent to prove it.

- About 432,000 requests through each proxy, and none of the 518,000 attacks reached the app.
- No clean request denied outside a failure; at most 3 failed per proxy outside one.
- All 91 failures and 158 edits recovered within 5 minutes, and no status claimed protection
  that its canary disproved, in 7,671 checks.
- No memory growth: the engines and the operator within 5 MiB of where they started.
- Rate limits held in every burst. With the SIEM sink failing half its requests, then down for 10
  minutes, the engines dropped no event and requests' p99 didn't move.

The first soak, of rc.1, earned its keep: after a rollout of the operator, a new leader could
report a policy `Enforced` through raw Envoy before an engine that hadn't reconnected yet ran it
([#922](https://github.com/inkwall-dev/inkwall/issues/922)). rc.2 fixes it, and was soaked
again. The [table](/docs/how-it-works/#measured) has the numbers per proxy.

## Upgrading

0.7.0 changes the API in ways the [upgrade notes](/docs/upgrading/) list one by one: the CRS
settings of a rule set binding move under `crs`, `ruleSets[].ref.namespace` and
`InkwallConfig.spec.engine.jsonDenials` are deprecated (with warnings, still working), and the
operator's memory limit is 1Gi. Read them, then upgrade the chart and restart the proxies whose
pods run the engine, or let `spec.engine.rollout: Automatic` do it:

```sh
helm upgrade inkwall oci://ghcr.io/inkwall-dev/charts/inkwall --version 0.7.0 \
  --namespace inkwall-system --reset-then-reuse-values
```

Before production traffic depends on it, go through the [production checklist](/docs/production/).
The full notes are on the [release](https://github.com/inkwall-dev/inkwall/releases/tag/v0.7.0).
0.7, 0.6 and 0.5 are supported.

## Next: v1.0.0

v1.0.0 promotes the API out of `v1alpha1`, with a conversion webhook for `WAFPolicy`, a preflight
that lists objects still using deprecated fields, and a compatibility promise; Kubernetes 1.31
becomes the floor. See the [roadmap](/docs/roadmap/).
