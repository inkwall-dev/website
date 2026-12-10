---
title: Testing rules
description: Check verdicts, run test suites in CI, get exclusions suggested from the events, and measure performance, without sending real traffic.
order: 5
---

`inkwallctl` is on the [releases page](https://github.com/inkwall-dev/inkwall/releases), next to the
engine; `inkwallctl version` prints which release it is. The full guide is
[`docs/testing-policies.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/testing-policies.md).

## inkwallctl test

`inkwallctl test` shows the verdict and the matching rules for a request, given like a curl
command, as raw HTTP in a file (`--request`), or as a browser HAR export (`--har`). It runs the
engine's checks in-process with the same flags as the engine (`--paranoia-level`, `--rules`,
`--disable-rule-groups`, ...), or against a running engine with `--engine`. Unlike the engine, its
`--mode` defaults to `block`. `inkwallctl test -h` lists every flag.

```console
$ inkwallctl test 'http://shop.example.com/?id=1%27%20OR%20%271%27%3D%271'
deny  403  GET /?id=1%27%20OR%20%271%27%3D%271  reason=rule  rules=942100,949110  interrupting=949110  matches=942100@ARGS:id,949110@TX:blocking_inbound_anomaly_score  score=5  847µs
```

Each line shows the verdict, the status, the request, why, the matched rule IDs, where each rule
matched (`rule@variable`: rule 942100 matched the query argument `id`), the request's anomaly
score and the time the check took. `--json` has the same as `matches` and `anomaly_score`.

`--expect allow|deny` turns it into a CI check for rule changes: replay a HAR of your checkout
flow with your exclusions, and fail the build if a legitimate request would be blocked.

```sh
inkwallctl test --rules my-exclusions.conf --expect allow --har checkout-flow.har
```

### Test WAFPolicy objects

`--policy` tests the `WAFPolicy` objects you keep in Git before they reach the cluster. With the
rule sets (`--rule-set`), ConfigMaps (`--configmap`), `WAFIPList` objects, and the Ingresses,
Traefik IngressRoutes, Gateway API HTTPRoutes or Istio VirtualServices (`--ingress`) they use, it
resolves them as the operator does (each request goes to the policy of its host and path, and
`policy=` names it) and compiles them as the engine does.

- A file, or a directory of `.yaml`, `.yml` and `.json` files, may hold several YAML documents of
  any of these kinds, or `kubectl get -o yaml` output. Each object is read by its kind, whichever
  flag named the file.
- Fields are checked as the API server's strict field validation does: a misspelled field is an
  error, not a setting silently left out.
- Without `--ingress`, a single policy applies to every request; several policies need the
  Ingresses, IngressRoutes or HTTPRoutes they target.
- An IngressRoute's match rules are read as the operator reads them: `Host`, `Path` and
  `PathPrefix`, joined by `&&`. A policy whose IngressRoute has any other rule isn't enforced, and
  `inkwallctl` says which rule.
- An HTTPRoute is read as the operator reads it: its hostnames × its rules' matches (only the rule
  a policy's `sectionName` names), with `Exact` and `PathPrefix` paths and methods. Its wildcard
  hostnames cover subdomains at any depth. A policy whose HTTPRoute has a regular expression path,
  or header or query parameter matches, isn't enforced, and `inkwallctl` says which match.
- Objects the operator would reject, such as a missing rule set or rules that don't compile, are
  errors.
- Objects without a namespace go to `--namespace` (default `default`), as with `kubectl apply -n`.
- `--client-ip` sets the client's address, for policies with [IP lists](/docs/policies/).
- The inspection deadline is raised to 10 s, so a slow CI runner can't turn a verdict into a
  timeout.

```console
$ inkwallctl test --policy wafpolicy.yaml --rule-set wafruleset.yaml --configmap configmap.yaml \
    --ingress ingress.yaml --request requests.http
allow      GET /products/42  policy=shop/storefront  580µs
deny  403  GET /?id=1%27%20OR%20%271%27%3D%271  policy=shop/storefront  reason=rule  rules=942100,949110  interrupting=949110  matches=942100@ARGS:id,949110@TX:blocking_inbound_anomaly_score  score=5  623µs
log        GET /api/orders?debug=true  policy=shop/api  reason=rule  rules=100100  interrupting=100100  matches=100100@ARGS:debug  20µs
allow      GET /?id=1%27%20OR%20%271%27%3D%271  reason=no_policy  0s
```

In CI, keep attacks and legitimate traffic next to the policies, or in a [suite](#test-suites). A
wrong verdict exits 1, an error 2:

```sh
inkwallctl test --policy k8s/waf/ --expect deny --request test/waf/attacks.http
inkwallctl test --policy k8s/waf/ --expect allow --har test/waf/legitimate.har
```

### Test the bundle a cluster enforces

`--bundle` tests the policies the cluster runs, from its `inkwall-bundle` Secret, and `--bundle-key`
checks the bundle's signature with the cluster's key:

```sh
kubectl -n inkwall-system get secret inkwall-bundle -o yaml > bundle.yaml
kubectl -n inkwall-system get secret inkwall-bundle -o jsonpath='{.data.ed25519\.pub}' > bundle.pub
inkwallctl test --bundle bundle.yaml --bundle-key bundle.pub --har traffic.har
```

A bundle too large for one Secret is split into chunk Secrets. `inkwallctl` then prints the
`kubectl get secret` command that saves the bundle Secret with its chunks.

### Test suites

Since 0.5.0, a suite keeps the requests and the verdicts they must get in one file, and
`inkwallctl test --suite` checks each case. A case can also hold the upstream's response, to test
the response rules (data leaks) offline. The format is experimental: it may change in a minor
release.

```yaml
policy: wafpolicy.yaml       # paths are relative to the suite file
ingress: route.yaml
cases:
  - name: a login form passes
    request: {method: POST, uri: /login, host: shop.example.com, body: "user=alice&password=b"}
    expect: {action: allow}
  - name: SQL injection is denied
    request: {url: "http://shop.example.com/search?q=1' OR '1'='1"}
    expect: {action: deny, status: 403, rules: [942100], policy: shop/web}
  - name: an SQL error page is not leaked
    request: {uri: "/item?id=7", host: shop.example.com}
    response:
      status: 500
      headers: {Content-Type: text/html}
      body: "You have an error in your SQL syntax; check the manual"
    expect: {action: deny, phase: response}
```

```sh
inkwallctl test --suite test/waf/suite.yaml --junit waf-results.xml
```

A case's request is inline, or a `file` of raw HTTP requests or a HAR, every one of which must
meet the expectation. `expect` takes `action`, `status`, `rules`, `exactRules`, `notRules`,
`policy` and `phase`. A failing case says what was expected and what the verdict was, and the run
exits 1. `--junit` writes the results as JUnit XML, which CI systems show as test reports.

## inkwallctl tune

Since 0.5.0, `inkwallctl tune` reads detect mode's security events (the engines' logs with
`--from-logs`, or the events API's, one JSON object per line), groups them by policy, path, rule
and variable, and suggests the narrowest exclusion for each group: a rule on one exact path for one
argument, argument name, cookie or header.

```console
$ kubectl -n traefik logs -l app.kubernetes.io/name=traefik -c inkwall-engine --since=168h >engine.log
$ inkwallctl tune --from-logs engine.log
15 security events

WAFPolicy shop/storefront: 13 logged requests would be denied in Block mode
  942100@ARGS:q on /search: 6 times, 4 client IPs (request IDs req-q0, req-q1, req-q2)
  942440@REQUEST_COOKIES:session_hint on /account: 1 time, 1 client IP (request IDs req-c1)
  Suggested exclusions:
    rules 942440, on /account, for cookie session_hint
    rules 942100, on /search, for argument q
```

- It never suggests the anomaly score rules (949110 and the like), nor a rule off for every path;
  a rule off for every variable on a path only with `--broad`.
- A repeated argument (rule 921180) is excluded as rule 921170, which counts the argument, for
  that argument name: an exclusion of 921180 itself wouldn't stop it.
- A REST API's `PUT`, `PATCH` and `DELETE` show up as `911100@REQUEST_METHOD`. No exclusion names
  a method: list the methods the application serves in the rule set binding's
  `crs.allowedMethods` instead.
- Many client IPs in one group point to a false positive; one client IP, to a scanner or an
  attack. Check each group before you add it; `--min-count` leaves out what was seen fewer times.
- `-o yaml` writes the exclusions to add. With `--policy` (and `--rule-set`, `--configmap`,
  `--ingress`), it writes the policies with the exclusions appended, ready to test with
  `inkwallctl test --policy` and to apply.

Engines log at most 10 security event lines per second for each policy and rule; the rest are
counted in `inkwall_security_event_logs_suppressed_total`. The events sent to the operator aren't
limited.

## inkwallctl bench

`inkwallctl bench` replays a fixed mix of benign and attack requests and reports p50, p99 and
p99.9 latency per request class, and throughput per core.

- `--rate 2000` holds a fixed load, to measure latency below saturation. Latency is counted from
  when each request was due, so a slow engine can't hide its queueing delay.
- `--engine URL` measures a running engine instead of the in-process checks.

The repository also runs the OWASP CRS regression suite, about 4,500 tests, through the engine on
every pull request (`make crs-test`).
