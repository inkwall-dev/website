---
title: Production checklist
description: What to set and check before production traffic depends on Inkwall, from versions, the operator and the engines to Detect and Block, false positives, failure modes, client IP, network policies, the signing key, monitoring, events, the emergency switch, upgrades and scale.
order: 1.5
---

A checklist for a cluster whose traffic depends on Inkwall, from v0.7.0, the first release to run
in production. Each item says what to set or check, and links to the page that explains it. The
full guide is
[`docs/production.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/production.md).

## Versions

- **Pin the chart.** Install with `--version <version>`, not whatever is latest, and keep the
  version in Git if a GitOps tool installs it
  ([GitOps](/docs/gitops/#installing-the-chart-with-a-gitops-tool)). `operator.image.digest` and
  `engine.image.digest` pin the images by digest.
- **Verify what you install**: the images, the chart and the binaries are signed with cosign v3
  ([Verify the release](/docs/getting-started/#verify-the-release)).
- **Run a supported release**: the latest three minor versions get security fixes
  ([SECURITY.md](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/SECURITY.md#supported-versions)).
- **Run supported proxies**: Kubernetes 1.29 or later; **Traefik v3.7 or later** (before v3.7,
  Traefik forwards `Upgrade: h2c`, and requests on such a connection reach the app uninspected);
  Envoy Gateway v1.9 or later; Istio 1.28 or later; HAProxy 3.1 or later; raw Envoy 1.33 or later
  ([Proxies](/docs/proxies/)).

## The operator

- **Keep two replicas or more** (`operator.replicas`, 2 by default). One leads; all serve the
  webhooks. The chart adds a PodDisruptionBudget and prefers different nodes; spread them across
  zones with `operator.topologySpreadConstraints`.
- **Know what depends on it.** Traffic doesn't: engines keep enforcing their last bundle. But the
  validating webhook fails closed, so while no replica answers, saving a `WAFPolicy` or rule set is
  refused. And while a policy is in `Block` mode, the Pod webhook fails closed too: new Traefik,
  HAProxy and Istio ingress gateway pods can't start
  ([When the operator is down](/docs/operations/#when-the-operator-is-down)). Give the operator an
  `operator.priorityClassName` that outranks the workloads it protects.
- **Size its memory.** It requests 100m CPU and 128Mi, with a 1Gi limit, and sets `GOMEMLIMIT` to
  90% of the limit. [SIEM export](/docs/siem-export/) adds its buffer (`values.yaml` gives the
  formula); [geo blocking](/docs/geo-blocking/) adds up to about 100 MiB on the leader while it
  compiles a country database. Its memory grows with the policies and routes, not the engines.

## The engines

- **Run several replicas of each proxy.** An engine runs in each proxy pod and answers only that
  pod's requests. While it is down, its pod isn't ready
  ([When the engine is down](/docs/operations/#when-the-engine-is-down)). Give the proxies
  PodDisruptionBudgets too.
- **Size the engines** with `InkwallConfig.spec.engine.resources`: by default 100m CPU and 128Mi
  requested, a 512Mi memory limit and no CPU limit. Keep it so: CPU throttling shows as tail
  latency on every request. Memory grows with the distinct rule sets in the bundle: about 20 MiB
  for the first Core Rule Set, and 2.1 MiB for each further one.
- **Give it CPU.** An engine evaluates at most two requests per CPU at once; past that, requests
  get the policy's failure mode, with reason `overload` (alert `InkwallEvaluationSlotsSaturated`).
- **New settings reach new pods.** Restart the proxy pods after a change of the engine's settings;
  for upgrades, `spec.engine.rollout: Automatic` replaces the pods one at a time through the
  Eviction API, which respects their PodDisruptionBudgets
  ([Rolling out a new engine](/docs/operations/#rolling-out-a-new-engine)).
- **Choose what a new engine does without a bundle** (`spec.engine.bootstrapMode`): with no cached
  bundle, the bundle Secret unreadable and the operator unreachable, it waits up to 10 seconds,
  then allows every request (`AllowAll`, the default) or rejects them (`DenyAll`).

## Detect, then Block

- **Start every policy in `Detect` mode** (the default), on real traffic, for a week or a release
  cycle. Exclude the false positives narrowly, test the policy offline, then switch to `Block` one
  policy at a time ([Monitoring](/docs/monitoring/)).
- **Before Block mode, allow the methods a REST API uses.** The CRS allows only GET, HEAD, POST
  and OPTIONS, so rule 911100 denies PUT, PATCH and DELETE: in the false-positive run, most of the
  denials at paranoia level 1, 14 to 15% of the requests of Gitea and Directus. No exclusion names
  a method; list the methods in the rule set binding:

  ```yaml
  spec:
    ruleSets:
    - ref: {kind: ClusterWAFRuleSet, name: owasp-crs-v4}
      crs:
        allowedMethods: [GET, HEAD, POST, OPTIONS, PUT, PATCH, DELETE]
  ```

- **Explain and tune.** `inkwallctl explain request <request-id>` says why a request was denied
  and the narrowest exclusion; `inkwallctl tune` suggests exclusions from the events
  ([Testing rules](/docs/testing-rules/#inkwallctl-tune)).
- **Test in CI**: keep the attacks and the false positives as files, and run `inkwallctl test` on
  every change to a policy ([Testing rules](/docs/testing-rules/)).
- **Check the status, not only the object.** A policy protects its routes once it is `Ready`
  (`Programmed`: its routes are wired; `Enforced`: every engine runs it). `inkwallctl status`
  exits 1 when something needs attention.

## False positives

What a default policy denies of a real application's traffic, nothing excluded: the built-in CRS
in `Block` mode, `inkwallctl test --har` on recorded traffic (every denial is a false positive).

| Application | Requests | Paranoia level 1 | Paranoia level 2 |
|---|---|---|---|
| Juice Shop | 560 | 4.11% | 8.21% |
| Gitea | 335 | 15.22% | 27.16% |
| WordPress | 762 | 2.1% | 3.94% |
| Directus | 147 | 14.29% | 40.14% |

The traffic is each application's users and scripts, with free text, code and JSON that are hard
on a WAF. At level 1, most of the denials are rule 911100, the CRS's allowed methods
([above](#detect-then-block)), and `inkwallctl tune` suggests exclusions for the rest. Your own
application differs: start in `Detect` mode, or replay a HAR file of your traffic with
`inkwallctl test --har`. Levels 3 and 4, and the rules behind each rate, are in the
[full tables](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/CONTRIBUTING.md#battle-test).

## Failure modes

- **Set `failureMode` and `timeout` per policy.** A request the engine can't inspect within the
  policy's `timeout` (250ms by default, at most 1s) gets its `failureMode`: unset, `Closed` (503)
  in `Block` mode and `Open` in `Detect` mode. Raise `timeout` for routes that take large bodies.
- **Know what each proxy does when the engine is down.** Traefik answers 500 in both modes, since
  its ForwardAuth can't fail open. Envoy Gateway (500) and Istio (503) let requests through only
  when every policy on the route fails open. HAProxy answers 503 when every policy on the Ingress
  fails closed.

## Client IP

- **Behind a load balancer, make the engine see the client.** Otherwise every client is the load
  balancer, for IP lists, [rate limits](/docs/rate-limits/), [geo blocking](/docs/geo-blocking/)
  and in every event. Use the PROXY protocol or `externalTrafficPolicy: Local`; behind an HTTP load
  balancer, set `spec.engine.clientIP.trustedProxies` to its addresses ([Client IP](/docs/client-ip/)).
- **Trust only what is in front of the proxy.** A wrong `trustedProxies` or `trustedHops` lets
  clients choose their address; close every path to the proxy that skips the load balancer
  ([Behind an HTTP load balancer](/docs/client-ip/#behind-an-http-load-balancer)).

## Network policies

- **Turn on the chart's** with `networkPolicy.enabled: true`, narrowed with
  `networkPolicy.webhookFrom` and `metricsFrom`, and `networkPolicy.egress.enabled: true`
  ([Network policies](/docs/operations/#network-policies)).
- **Open the proxy namespaces' side yourself.** The chart doesn't own them: let the engines reach
  the operator's distribution port (9445) and the API server, and Prometheus reach their
  `inkwall-admin` port. With egress limited, also let the operator reach the gateway pods of Envoy
  Gateway, Istio and the HAProxy controller for its probe, or their policies stay `Unverified`.
- **Keep the proxy namespaces trusted.** A pod in one of `injection.proxyNamespaces` with a proxy's
  labels gets the engine and read access to the bundle, which holds every namespace's policies.
  List only namespaces where only the people who run the proxy create pods
  ([Proxy namespaces](/docs/operations/#proxy-namespaces)).

## The signing key

- **Rotate it on a schedule**: `spec.signingKey.rotationInterval` on the `InkwallConfig` (`2160h`
  for 90 days, at least `1h`). Traffic is unaffected ([Key rotation](/docs/key-rotation/)).
- **Guard the release namespace.** The key is the Secret `inkwall-bundle-signing-key` there.
  Whoever can read it can sign a bundle every engine trusts. `helm uninstall` keeps it.

## Monitoring

- **Turn on the monitoring kit**: `metrics.serviceMonitor`, `podMonitor`, `prometheusRule` and
  `dashboard` ([Monitoring](/docs/monitoring/)). Prometheus must be able to scrape pods in the
  proxy namespaces.
- **Route the alerts.** Each has a runbook: `InkwallEngineDisconnected`, `InkwallBundleRejected`,
  `InkwallRequestsUninspected`, `InkwallEvaluationSlotsSaturated`, `InkwallAdapterErrors`,
  `InkwallEnginesBehind`, `InkwallWiringFailures`, `InkwallBundleNearSizeLimit` and
  `InkwallBundleChangesHeld`.
- **Serve the operator's metrics over HTTPS** with `metrics.secure.enabled`
  ([Metrics over HTTPS](/docs/monitoring/#metrics-over-https)).

## Logs and security events

- **Collect the engines' logs.** Each security event is a JSON line, `"msg":"security event"`, in
  the `inkwall-engine` container of the proxy pods. Keep `spec.engine.logLevel` at `Info` or
  `Warn`: `Error` hides the events (they still go to the operator). Or send them to your SIEM
  ([SIEM export](/docs/siem-export/)).
- **Keep the audit log of policy changes.** Each change of a policy, rule set, IP list or
  `InkwallConfig` is a `"msg":"policy change"` line in the operator's log, from every replica: ship
  it with the rest ([Audit log](/docs/audit-log/)). The API server's audit log stays the
  authoritative record.
- **Redact what your events must not carry.** Snippets of credentials, cookies and response bodies
  are never sent; `spec.events.redact` adds header and argument names, or turns snippets off
  ([Redacting security events](/docs/operations/#redacting-security-events)).

## The emergency switch

- **Know how to suspend inspection.** `spec.suspend: true` on the `InkwallConfig` named `default`
  makes every engine allow every request within seconds, and removes nothing. If the
  `InkwallConfig` lives in Git, change it there, or your GitOps tool undoes the switch
  ([Emergency switch](/docs/operations/#emergency-switch)). Going back from `Block` to `Detect` on
  one policy is the narrower switch.

## Upgrades

- **Read the version's notes** in [Upgrading](/docs/upgrading/) before each upgrade: the chart,
  then the proxies' pods.
- **Keep engines at the operator's version.** A policy that uses a field the engines don't know
  yet stays `Enforced=False` (`EnginesOutdated`) until they run a release that does.

## Scale

The operator's design targets, measured by `make scale-test SCALE=full`:

| | Target | Measured |
|---|---|---|
| `WAFPolicy` objects | 5,000 | 5,000, each with 10 routes |
| Routes | 50,000 | 50,000 |
| Engines per cluster | 500 | 500 |
| Change to every engine, p95 | under 10 s | 4–5 s at 5,000 policies and 500 engines |
| Operator memory | under 512 MiB | a peak RSS of 400–420 MiB at 5,000 policies and 500 engines; under 200 MiB at 1,000 |
| Bundle, compressed | 900 KiB in one Secret, 7,200 KiB in chunks | 134 KiB at 5,000 policies |

A cluster near these numbers should raise `operator.resources.limits.memory`. The bundle is the
hard limit: past it, changes are held back namespace by namespace, the namespace with the largest
share first, while the others are published; `spec.bundle.namespaceShare` and
`spec.bundle.clusterReserve` keep room for the other namespaces and for CRS upgrades
([Bundle size](/docs/operations/#bundle-size)). The details are in
[design 0004 §8](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/design/0004-operator.md#8-scale-targets-v1).
