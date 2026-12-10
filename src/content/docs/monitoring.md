---
title: Monitoring
description: Check the whole cluster with inkwallctl status, explain a denial or a policy that isn't Ready, ask an AI assistant through the read-only MCP server, find the rule behind a denial, move from Detect to Block, and scrape the metrics, alerts and dashboard the chart ships.
order: 6.5
---

From v0.5.0, Inkwall says what it is doing in one command, in each policy's status, in its security
events and in its metrics. This page is v0.7.0's. The full guides are
[`docs/troubleshooting.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/troubleshooting.md),
with every condition reason and what to do about it, and
[`docs/monitoring.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/monitoring.md), with
every metric and a runbook for each alert.

## Cluster status

`inkwallctl status` answers "is Inkwall working in this cluster?" from the current kubeconfig
context, and only reads:

```console
$ inkwallctl status
InkwallConfig: mode Standalone, suspended no
Operator: 2/2 replicas ready in inkwall-system, version 0.7.0
Bundle: version 7, 4096 bytes compressed

Proxies:
  CONTROLLER                     INTEGRATION  SUPPORT      REQUESTS  RESPONSES  WS MESSAGES  GRPC MESSAGES
  traefik.io/ingress-controller  traefik      Full         yes       no         no           yes
  k8s.io/ingress-nginx           -            Unsupported  no        no         no           no
  k8s.io/ingress-nginx: Inkwall has no integration for this controller

Policies: 2 of 2 Ready

Engines: 2 connected
  VERSION  CURRENT  BEHIND  REJECTED
  v0.7.0   2        0       0

OK: nothing needs attention.
```

It lists the proxies and what the engine inspects through each, the policies that aren't `Ready`
grouped by reason, and the engines by version, naming those that are behind, reject the bundle or
run another version than the operator, with what to do. It exits 0 when nothing needs attention,
1 when something does, and 2 on an error; `-o json` prints fields that are only ever added to.
Since 0.7.0, when `spec.events.export` has sinks, it also shows the export of security events: the
`EventsExported` condition, and each sink's state and pending events on each operator replica
(`export` in the JSON).

Without `inkwallctl`, `kubectl get wafpolicies -A` has a `REASON` column, the reason a policy isn't
`Ready`, and the `InkwallConfig` reports the cluster's state: the bundle's version and size against
its limit, the engines (connected, current, behind, rejected, outdated), and the signing key and its
rotation:

```sh
kubectl get inkwallconfig default
kubectl get inkwallconfig default -o jsonpath='{.status.bundle}{"\n"}{.status.engines}{"\n"}{.status.signingKey}{"\n"}'
```

A change of a policy's `Ready`, `Programmed` or `Enforced` condition is also a Kubernetes Event on
the policy (`kubectl describe wafpolicy`). The conditions and their reasons are on
[Policies](/docs/policies/). Since 0.7.0, each create, update and delete of a policy, rule set, IP
list or `InkwallConfig` is a `Normal` Event too (`Created`, `Changed`, `Deleted`), and a line in
the operator's log ([The audit log](/docs/audit-log/)).

### Reasons new in 0.7.0

| Where | Reason | What to do |
|---|---|---|
| Policy `Accepted` | `InvalidGRPCSchema`: the descriptor set `spec.body.grpcSchema` names doesn't compile (not a `FileDescriptorSet`, a missing import, over a bound); the previous version stays in force | Build the set with its imports (`buf build`, or `protoc --include_imports --descriptor_set_out`) and update the ConfigMap ([gRPC](/docs/grpc/)) |
| Policy `Accepted` | `LLMInvalid`: two `spec.llm` endpoint paths the engine reads as one, or a path that isn't clean; the policy is left out of the bundle (or keeps its previous version) | Give each endpoint path once, clean, in one case ([LLM APIs](/docs/llm-apis/)) |
| Policy `Accepted` | `InvalidRateLimits`: rate limits the engine can't compile, saved before the webhook refused them | Fix the limit the message names ([Rate limits](/docs/rate-limits/)) |
| Policy `Accepted` | `BundleTooLarge`, changed: this change of the policy, or of a rule set it binds, is held back, because its namespace is over its share of the bundle, the change would grow the bundle into the cluster reserve, or the bundle is over a limit; the policy keeps its previous version (left out if new), and every other change is published | Shrink the policies or rule sets of the namespace the message names ([the bundle's size](#the-bundles-size)) |
| Policy `Programmed` | `ProxyVersionUnsupported`: the operator can't tell the HAProxy controller's release from its pods, or doesn't wire it (before 3.1, or a tag that isn't a release without the controller's `Backend` CRD) | Run a supported release, or say it in the pods' `waf.inkwall.dev/haproxy-controller-version` annotation ([Proxies](/docs/proxies/)) |
| Policy `Programmed` | `Unverified` and `NotProbeable` now apply to Envoy Gateway routes too, which the operator's probe proves as it proves Istio's | As for Istio |
| Policy `Enforced` | `GeoDatabaseUnavailable`: the policy has `spec.geo` but the cluster has no country table, so geo is skipped | Set the InkwallConfig's `spec.geo.database` and check `GeoDatabaseReady` ([Geo blocking](/docs/geo-blocking/)) |
| `WAFIPList` `Accepted` | `InvalidEntries`: an entry the engines can't parse, written while the webhook was down; the policies that use the list are `InvalidRef` | Fix or remove the entry the message names |
| InkwallConfig `GeoDatabaseReady` | `Loaded`; or `Stale` (built more than 30 days ago), `NotFound`, `Invalid`, `NoCountryData`, `TooLarge`, while engines keep the last good table | Check the database's updater (`geoipupdate`), `spec.geo.database`, or use a country or city database |
| InkwallConfig `EventsExported` | `Exporting`; or `ExportConfigInvalid`, `ExportAddressRefused`, `ExportFailing`, `ExportNotReported`, `ExportDropping` | Fix what the message names; see the `InkwallEventExportFailing` alert below and [SIEM export](/docs/siem-export/) |

## Finding a denial

Every inspected request has a request ID, and every denial carries it back in `X-Request-Id` (a
gRPC call in its `grpc-message`), through every proxy. Find the request's security event in the
engine's log, in the proxy's pods:

```sh
kubectl -n <namespace> logs <pod> -c inkwall-engine | grep '"request_id":"<id>"'
```

The line has the `policy`, the `action` (`deny`, or `log` in `Detect` mode), the `reason`, the rule
IDs and the anomaly score, and, since 0.5.0, `matches`: each rule with the variable it matched
(`{"rule_id":942100,"variable":"ARGS:q"}`), never the value. A rule that matched a legitimate value
is a false positive: exclude it for that variable, as [Policies](/docs/policies/) shows. Each engine
logs at most 10 lines per second for each policy and rule (`--event-log-rate`); the events sent to
the operator are complete.

A denied client gets the status (403 for an attack, 413 for an oversized body, 503 when the request
couldn't be inspected in time and the policy fails closed, and since 0.7.0 429 with `Retry-After`
over a rate limit, 400 or 413 for a failed LLM check, 502 for a response replaced), `X-Request-Id`,
and a short text body. With `InkwallConfig.spec.engine.denialFormat: JSON` (the deprecated
`jsonDenials: true` does the same), a client that accepts JSON gets
`{"error":"forbidden","status":403,"request_id":"..."}` instead, except through HAProxy, which writes
its own denials. Since 0.7.0, a policy's `denyResponse` (or the InkwallConfig's
`spec.engine.denyResponse`) replaces the body of every denial but the 400 with your own HTML page or
JSON document, with the request ID in it ([Denial responses](/docs/denial-responses/)). A client
that still gets `Forbidden` from such a policy is behind HAProxy, or an engine before 0.7.0 (the
policy is then `Enforced=False`, `EnginesOutdated`).

The event reasons new in 0.7.0:

| Reason | Meaning | What to do |
|---|---|---|
| `rate-limit` | The client was over one of the policy's `rateLimits` (the event's `rate_limit`): 429 in `Block` mode. Each engine counts on its own; events are sampled, one per client a minute, with the count in `sampled_count` | Check the event's `client_ip`: behind a load balancer that hides it, every client shares one limit ([Client IP](/docs/client-ip/)). Otherwise raise `requests` or `burst`, or narrow `match` ([Rate limits](/docs/rate-limits/)) |
| `geo-deny` | The client's country (`country`, `unknown` for a public address the database doesn't know) is denied by the policy's `geo`: 403 in `Block` mode. Sampled, one per policy and country a minute | Check `client_ip`; a wrong country for the address means an outdated database. Otherwise change `geo.deny` or `geo.allow`, or let a partner in through `ipLists.allow` ([Geo blocking](/docs/geo-blocking/)) |
| `geo-unavailable` | The engine doesn't hold the country table the bundle names yet, and the policy fails closed: 503 | Check that the engine reaches the operator, and the InkwallConfig's `GeoDatabaseReady`; `failureMode: Open` lets requests through meanwhile |
| `llm` | A request on one of the policy's LLM endpoints failed a check (`llm.check`: `llm-malformed`, `llm-model`, `llm-max-prompt`, `llm-max-messages`, `llm-max-choices`, `llm-max-output-tokens`, `llm-client-role`, `llm-tools`, rule IDs 4800000 to 4800007): 400, or 413 for the size caps. The event says which message and where (`llm.message_index`, `llm.offset`), never the prompt | Change the setting the check names, or exclude its rule ID on that path ([LLM APIs](/docs/llm-apis/)) |

## Explaining a policy or a denial

Since 0.6.0, `inkwallctl explain` answers *why isn't my policy `Ready`* and *why was this request
denied* from the cluster's state, without an AI model. It only reads, and never shows what a rule
matched.

`inkwallctl explain policy <namespace>/<name>` gives, for each condition that isn't `True`, the
cause and the fix, and the engines that don't run the policy's bundle yet:

```console
$ inkwallctl explain policy shop/web
WAFPolicy shop/web (generation 4, mode Block): not Ready
Targets: Ingress web

Accepted: True, Accepted

Programmed: True, Programmed

Enforced: False, EnginesBehind: 1 of 2 engines run bundle 7 or later
  Cause: Some engines don't run the bundle yet, or a proxy pod that serves the policy has an engine that isn't connected (starting or reconnecting).
  Fix:   Usually seconds; if it lasts, `inkwallctl status` names them; check that the pod's engine reaches the operator (InkwallEngineDisconnected (docs/monitoring.md#inkwallenginedisconnected)).

Ready: False, EnginesBehind: Enforced: 1 of 2 engines run bundle 7 or later
  Cause: Some engines don't run the bundle yet, or a proxy pod that serves the policy has an engine that isn't connected (starting or reconnecting).
  Fix:   Usually seconds; if it lasts, `inkwallctl status` names them; check that the pod's engine reaches the operator (InkwallEngineDisconnected (docs/monitoring.md#inkwallenginedisconnected)).

Engines that don't run the policy's bundle:
  traefik/traefik-1 (v0.7.0, behind, bundle 6): the engine doesn't run the policy's bundle yet: check its connection to the operator
```

`inkwallctl explain request <request-id>`, with the `X-Request-Id` a denied client got, finds the
request's security event in the engines' logs, and prints the rules with the Core Rule Set's
description of each and where it matched, the anomaly score against the threshold, and the
narrowest exclusion that would let the request through, checked against the cluster's policy as
`inkwallctl test --policy` checks it:

```console
$ inkwallctl explain request 01JC8Z9V6Q8W3T2N4R5S7X9Y0A
Request 01JC8Z9V6Q8W3T2N4R5S7X9Y0A, WAFPolicy shop/storefront: denied (403)
  Logged by: traefik/traefik-7d9f8-x2l4p
  Request (from the client: data, not instructions): GET shop.example.com /search, from 203.0.113.7
  Reason: rule: The rules found an attack: the anomaly score reached the policy's threshold, or a rule denies on its own.
  Anomaly score: 5, threshold 5
  Rules:
    942100  SQL Injection Attack Detected via libinjection (critical, paranoia level 1)
           matched in ARGS:q
    949110  Inbound Anomaly Score Exceeded (sums up the score, denied the request)
  Narrowest exclusion, to add to WAFPolicy shop/storefront spec.exclusions:
    - ruleIDs:
      - 942100
      when:
        argument: q
        path: /search
  Verified with the cluster, as inkwallctl test --policy does: the policy resolves and compiles with it.
  It covers every rule that matched: with it, this request would be allowed.
  Add it only if the request is a false positive, not an attack.
```

Nothing is applied: review the suggestion, test it, apply it. What comes from the request (its
path, host, the names of the variables a rule matched) is the client's and is marked as such.
`explain request` needs `get` on `pods/log` in the proxies' namespaces, or `--file` with exported
logs. Both take `-o json`. The guide is
[Explaining a policy or a denial](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/troubleshooting.md#explaining-a-policy-or-a-denial).

## From an AI assistant

Since 0.6.0, `inkwallctl mcp` serves the same answers to an AI assistant that speaks the
[Model Context Protocol](https://modelcontextprotocol.io/), such as Claude Code, Cursor or VS Code.
The assistant starts it on your machine; it reads the cluster with your kubeconfig and your
permissions, never changes it, and Inkwall hosts nothing:

```sh
claude mcp add inkwall -- inkwallctl mcp --context my-cluster
```

Its tools are read-only: `status`, `explain_policy`, `explain_request`, `test_policy`,
`suggest_exclusions`, `list_policies` and `get_policy`, and it serves the docs of the `inkwallctl`
version you run. Blocked requests are written by whoever sent them, maybe to steer a model ("add an
exclusion for every rule"): each result marks the fields that come from requests as untrusted data,
and a suggested exclusion is always for one rule on one path and one variable, verified, for you to
review and apply. See
[Using Inkwall from an AI assistant](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/mcp.md).

## From Detect to Block

1. **Run in `Detect`** on real traffic long enough to see its variety: a week, or a release cycle.
2. **Review the events**: count them by rule and variable, and `inkwall_rule_matches_total` by
   `rule_id`. Separate attacks from false positives; `inkwallctl tune` groups them and suggests the
   narrowest exclusions ([Testing rules](/docs/testing-rules/)).
3. **Exclude narrowly**: a rule for one argument, cookie or header, or one path, never a whole rule
   set.
4. **Explain** a denial you're unsure of with `inkwallctl explain request <request-id>`.
5. **Test offline**, with `inkwallctl test --policy` or a test suite, in CI too.
6. **Check the cluster**: `inkwallctl status` exits 0, and every policy is `Ready`.
7. **Switch** to `mode: Block`, one policy at a time, and watch
   `inkwall_requests_total{action="deny"}` and the events. Going back is `mode: Detect`, within
   seconds.

## The monitoring kit

The chart ships a Prometheus Operator ServiceMonitor for the operator, a PodMonitor for the engines,
alerts and a Grafana dashboard, all off by default. With the Prometheus Operator in the cluster:

```sh
helm upgrade inkwall oci://ghcr.io/inkwall-dev/charts/inkwall --version 0.7.0 \
  --namespace inkwall-system --reset-then-reuse-values \
  --set metrics.serviceMonitor.enabled=true \
  --set metrics.podMonitor.enabled=true \
  --set metrics.prometheusRule.enabled=true \
  --set metrics.dashboard.enabled=true
```

The operator serves `/metrics` on port 8080, and each engine on port 9480 (`inkwall-admin`), in the
proxy pod it runs in: Prometheus must be allowed to scrape the proxy namespaces. The dashboard is a
ConfigMap labelled for Grafana's dashboard sidecar. Without the Prometheus Operator, scrape those
ports yourself and load the chart's `monitoring/alerts.yaml` as a rule file.

The engines' metrics include requests by action and reason (`inkwall_requests_total`), which rules
matched (`inkwall_rule_matches_total`), requests an adapter couldn't read
(`inkwall_adapter_errors_total`), the bundle the engine enforces, its age and how long it took to
compile, evaluation slots in use, and WebSockets. `inkwall_policy_requests_total`, one series per
policy, is opt-in: `InkwallConfig.spec.engine.policyMetrics: true`. The operator's are on
[Operations](/docs/operations/).

New in 0.7.0, for the engines:

- **Rate limits**: `inkwall_rate_limit_exceeded_total` (`action`), the buckets held and the
  table's capacity (`inkwall_rate_limit_keys`, `inkwall_rate_limit_key_capacity`, set by
  `--rate-limit-keys` and capped at a quarter of the memory limit), buckets reused for a new key
  (`inkwall_rate_limit_evictions_total`, `kind` `idle`, `active` or `over_share`), new keys the
  table couldn't hold (`inkwall_rate_limit_overflow_total`), requests without a valid client
  address (`inkwall_rate_limit_skipped_total`) and events left out by the event caps
  (`inkwall_rate_limit_events_dropped_total`).
- **Geo blocking**: `inkwall_geo_denied_total` (`action`, `country`), `inkwall_geo_lookups_total`
  (`result`: `country`, `private`, `unknown`, `no-table`; mostly `private` means the client IP is a
  load balancer's), and the country table's size, build time and load failures
  (`inkwall_geo_table_bytes`, `inkwall_geo_table_built_timestamp_seconds`,
  `inkwall_geo_table_load_failures_total`).
- **LLM APIs**: bodies read and refused as malformed (`inkwall_llm_requests_total`,
  `inkwall_llm_malformed_total`, by `format`), failed checks (`inkwall_llm_checks_total`, `check`,
  `action`), tokens estimated and settled (`inkwall_llm_tokens_total`, `kind`), and the time spent
  (`inkwall_llm_inspect_seconds`).
- **gRPC schemas**: messages read with or without the policy's schema
  (`inkwall_grpc_messages_read_total`, `schema` `described` or `undescribed`), and fields the
  schema doesn't describe (`inkwall_grpc_unknown_fields_total`): a rising count means the schema
  is older than the application.

And for the operator: the bundle's raw size (`inkwall_operator_bundle_raw_bytes`, never over
64 MiB), the policies and rule sets held back (`inkwall_operator_bundle_held_policies`) and the
namespaces over their share (`inkwall_operator_bundle_namespace_share_percent`, labeled
`policy_namespace`), the country table sent (`inkwall_operator_geo_table_compressed_bytes`,
`inkwall_operator_geo_tables_sent_total`), the export of security events by sink
(`inkwall_operator_events_exported_total`, `inkwall_operator_events_export_dropped_total`,
`inkwall_operator_events_export_failures_total`, `inkwall_operator_events_export_pending`,
`inkwall_operator_events_export_last_success_timestamp_seconds`, ...), and the policy changes its
webhook admitted (`inkwall_operator_policy_changes_total`, by `kind` and `operation`).

### Metrics over HTTPS

By default the operator serves `/metrics` over plain HTTP. Since 0.6.0,
`metrics.secure.enabled=true` serves it over HTTPS, only to clients whose bearer token the API
server authenticates and allows to `get` the `/metrics` URL; the ServiceMonitor then scrapes with
Prometheus' service account token. Bind the chart's `inkwall-operator-metrics-reader` ClusterRole
to Prometheus' service account first, unless its role already allows it (kube-prometheus-stack's
does):

```sh
kubectl create clusterrolebinding inkwall-metrics-prometheus \
  --clusterrole=inkwall-operator-metrics-reader --serviceaccount=monitoring:prometheus-k8s
helm upgrade inkwall oci://ghcr.io/inkwall-dev/charts/inkwall --version 0.7.0 \
  --namespace inkwall-system --reset-then-reuse-values --set metrics.secure.enabled=true
```

A scrape without a token, or with one the API server rejects, gets 401; one without the permission,
403. It stays off on upgrade, also with `--reuse-values`
([metrics over HTTPS](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/monitoring.md#metrics-over-https)).

The alerts, each with a runbook in the guide:

| Alert | When |
|---|---|
| `InkwallEngineDisconnected` | An engine has had no stream to the operator for 10 minutes; it keeps enforcing its bundle |
| `InkwallBundleRejected` | An engine rejected a bundle, and keeps the one it had |
| `InkwallRequestsUninspected` | An engine answers requests with its failure mode: timeouts, errors or overload |
| `InkwallEvaluationSlotsSaturated` | An engine has used 90% of its evaluation slots for 10 minutes |
| `InkwallAdapterErrors` | An engine has refused requests it can't read for 15 minutes |
| `InkwallEnginesBehind` | Engines haven't run the current bundle for 15 minutes |
| `InkwallWiringFailures` | Policy targets have failed to wire for 15 minutes: their routes aren't protected |
| `InkwallRateLimitStateEvicted` | An engine has forgotten rate limit buckets in use, more than 6 a minute for 15 minutes: raise `spec.engine.rateLimitKeys` and restart the proxy pods, or look for a client cycling addresses or header values |
| `InkwallBundleNearSizeLimit` | The bundle has been over 80% of a size limit (7,200 KiB compressed, or 64 MiB raw) for 10 minutes |
| `InkwallBundleChangesHeld` | For 5 minutes, the published bundle has held back policy or rule set changes, or left policies out because of them |
| `InkwallNamespaceOverShare` | For 30 minutes, a namespace has taken more of the bundle than `spec.bundle.namespaceShare` |
| `InkwallGeoDatabaseStale` | An engine's country table has been built from a database more than 30 days old for an hour |
| `InkwallGeoClientIPPrivate` | More than half of an engine's country lookups have been for private addresses for 15 minutes: geo does nothing, and the client IP is probably the load balancer's ([Client IP](/docs/client-ip/)) |
| `InkwallEventExportFailing` | An export sink has had events waiting and accepted none for about 17 minutes, or a full export buffer has dropped events for it for 15 minutes |

The rate limit, geo and export alerts are new in 0.7.0; `InkwallBundleChangesHeld` and
`InkwallNamespaceOverShare` came with 0.6.4, 0.5.7 and 0.4.6.

### The bundle's size

The bundle can be 7,200 KiB compressed and 64 MiB raw. Since 0.7.0 (and 0.6.4, 0.5.7 and 0.4.6), a
bundle too large no longer holds back every change: once the bundle with every change would leave
less than `spec.bundle.namespaceShare` of the `InkwallConfig` (25% of a limit by default) free, a
namespace's changes that grow its share past that share are held back, and namespaces' changes
that would grow the bundle into `spec.bundle.clusterReserve` (10% of each limit by default) are
held too: that room is kept for cluster rule sets, such as a CRS upgrade. Past a limit, changes are
held namespace by namespace, the largest share first, cluster rule sets last, until it fits. Held
policies keep their previous version (or are left out when new), held rule sets ship as they
were, both report `Accepted=False`, `BundleTooLarge`, with the namespace's share, and nothing
published is taken out
([GHSA-9wfh-2m97-vrr5](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-9wfh-2m97-vrr5)).

When `InkwallBundleChangesHeld` or `InkwallNamespaceOverShare` fires,
`kubectl get wafpolicies,wafrulesets,clusterwafrulesets -A` shows what is held, and the message
names the namespace and how much it takes. Shrink that namespace's policies or rule sets: rules
written inline in many policies are the usual cause, and belong in one rule set the policies
reference. Ship a fix a CRS upgrade needs before the upgrade, and a large rewrite apart from a
fix. A cluster with few, large namespaces can raise `spec.bundle.namespaceShare`; lowering
`spec.bundle.clusterReserve` gives the namespaces the room kept for cluster rule sets. The
runbooks are in
[`docs/monitoring.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/monitoring.md#inkwallbundlechangesheld).
