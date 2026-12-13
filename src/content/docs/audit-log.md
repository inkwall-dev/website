---
title: Audit log
description: Who created, changed or deleted which Inkwall object, what the operator logs and never logs, the Events and the metric it records, shipping the log, and how it relates to the API server's audit log and the control plane.
order: 6.6
---

From v0.7.0, the operator records who created, changed or deleted which `WAFPolicy`, `WAFRuleSet`,
`ClusterWAFRuleSet`, `WAFIPList` or `InkwallConfig`, when, and what changed: one log line for each
change, a Kubernetes Event on the object, and a metric. It is always on and needs no setting. The
full guide is
[`docs/audit-log.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/audit-log.md).

## Where it comes from

The operator's validating webhooks get every create, update and delete of the five kinds, with the
user and the object before and after. Once a webhook admits a request, the replica that served it
records the change. It records nothing for:

- a request the webhook refuses;
- a dry run (`kubectl apply --dry-run=server`, `kubectl diff`): the webhooks are registered with
  `sideEffects: NoneOnDryRun`;
- an update that leaves the spec as it was: labels, annotations, finalizers and the status. The
  annotations the operator acts on are the exception; today there is one,
  [`waf.inkwall.dev/rotate-signing-key`](/docs/key-rotation/) on the `InkwallConfig`.

It is the operator's view, not the API server's, so it can miss a change or hold one twice:

- A change made while the operator is down isn't recorded. Deletes of most objects still don't need
  the operator (their webhook fails open, `failurePolicy: Ignore`), nor does any `InkwallConfig`
  operation. Deleting the control plane's objects (`inkwall.dev/source: saas`) still fails closed.
- A request that a later step refuses (another webhook, a quota) may be recorded although it was
  never saved.
- One change can be recorded more than once when the API server retries it, or when it is refused
  as a conflict and the client retries. The lines then have the same `uid` and `generation`: at
  most one was saved, so keep the last.

### Deletes while the operator is unreachable

A delete waits for the webhook. When the operator's pods are down, the API server fails at once and
the delete goes through. When the operator can't be reached but doesn't refuse (a network
partition, a hung pod), each delete of these kinds waits the webhook's full timeout, 2 s. A
namespace with 1,000 policies, rule sets and IP lists then takes about 33 minutes to delete. Lower
the chart's `webhook.timeoutSeconds` (1 s at least), or bring the operator back before deleting.

## The log line

Each change is one JSON line in the operator's log, at `INFO`, with `"msg":"policy change"` and
`"logger":"audit"`:

```json
{"time":"2026-11-21T10:04:12.311Z","level":"INFO","msg":"policy change","logger":"audit","operation":"update","kind":"WAFPolicy","namespace":"shop","name":"checkout","uid":"6f1c2a4e-0000-4000-8000-000000000001","generation":3,"resourceVersion":"4711","user":"alice","groups":["system:authenticated","platform"],"groupsOmitted":0,"serviceAccount":"","operator":false,"changes":[{"path":"spec.mode","old":"Detect","new":"Block"},{"path":"spec.skip.paths","added":1,"addedItems":["\"/static/*\""]}],"changesOmitted":0}
```

| Field | |
|---|---|
| `operation` | `create`, `update` or `delete` |
| `kind`, `namespace`, `name`, `uid` | The object (`namespace` is empty for `ClusterWAFRuleSet` and `InkwallConfig`) |
| `generation` | The object's `metadata.generation` after the change; on a delete, its last |
| `resourceVersion` | The version the update or delete applied to; empty on a create |
| `user`, `groups` | Who sent the request, as the API server authenticated them: its first 16 groups |
| `groupsOmitted` | The user's other groups, counted |
| `serviceAccount` | `namespace/name` when the user is a ServiceAccount, else empty |
| `operator` | `true` when the operator made the change itself: its control plane's objects in `Managed` mode |
| `changes` | The spec's changed fields, and the annotations the operator acts on |
| `changesOmitted` | Changes left out to keep `changes` under 4 KiB |

Each entry of `changes` is one changed field, by its path (`spec.mode`,
`spec.selector.matchLabels["app.kubernetes.io/name"]`,
`metadata.annotations["waf.inkwall.dev/rotate-signing-key"]`):

- a value: `old` and `new`, each absent when unset, cut to 128 bytes; an empty object shows as `{}`;
- a list: `added` and `removed` counts, and `addedItems` and `removedItems`, the first 5 of each as
  JSON, cut to 256 bytes each; or `reordered: true`. Items compare whole: a field changed inside one
  item shows as that item removed and the changed one added.

A create lists every field it sets as `new`, a delete every field the object had as `old`. Field
names are stable within `v1alpha1`: fields may be added, none renamed or removed.

## What is never logged

- No Secret's contents: these kinds only name Secrets, and the names are shown.
- `userInfo.extra`, which can carry tokens or session data.
- URLs beyond their scheme and host: `spec.events.export.sinks[].json.url`, `.otlp.endpoint` and
  `spec.controlPlane.endpoint` become `https://intake.example.com`.
- Under `spec.events.export`, any field whose name holds `header` shows `<redacted>`.
- No field holds a credential today. One added later, named or ending in `token`, `password`,
  `secret`, `apiKey`, `privateKey` or `credentials`, shows `<redacted>` with every value under it.
  Fields named `key` aren't credentials and are shown. These rules apply inside list items too.

What the log does hold, from the specs:

- **Rules written inline** in a rule set (`spec.source.seclang`), cut to 128 bytes, which may
  include a value a rule compares with, such as a key in an `@streq`. The control plane gets them
  too.
- **IP addresses**: a `WAFIPList`'s entries (up to 5 added and 5 removed per change) and the trusted
  proxies. Keep the log as you keep other logs that hold client addresses.

## Events

Each change is also a `Normal` Event on the object, from `inkwall-operator`: reason `Created`,
`Changed` or `Deleted`, with the user (`the operator` for its own changes) and up to 8 changed
paths:

```sh
kubectl get events -n shop --field-selector reason=Changed,involvedObject.kind=WAFPolicy
```

```text
Changed by alice: spec.mode, spec.skip.paths
```

Each replica records at most 100 Events at once per namespace, then 5 a second, for up to 1,024
namespaces at a time; past that, the others share one limit. Past the limit, changes are still
logged and counted. Events expire (one hour by default, the API server's `--event-ttl`): the log
line is the record to keep.

### Cluster-scoped objects

Events about `ClusterWAFRuleSet` and `InkwallConfig` go to the `default` namespace, where
Kubernetes keeps a cluster-scoped object's Events. Anyone who can read Events in `default` (a
`view` RoleBinding there, or a ClusterRole that reads Events everywhere) sees who changed them and
which paths, but no values:

```sh
kubectl auth can-i list events.events.k8s.io -n default --as=<user>
```

If they shouldn't, don't grant `get`, `list` or `watch` on `events` in `default`, in either the
`events.k8s.io` or the core group, beyond the people who run the cluster. Keep the log's readers to
the same people.

## The metric

`inkwall_operator_policy_changes_total{kind, operation}` counts the changes each replica recorded
([monitoring](/docs/monitoring/)). Sum it over the replicas:

```promql
sum by (kind, operation) (increase(inkwall_operator_policy_changes_total[1h]))
```

## Shipping the log

The lines go to the operator's standard output with its other logs. Each change is logged by the
one replica that admitted it, so collect every replica's logs. With a collector that parses JSON,
keep the lines whose `msg` is `policy change`, for example in
[Fluent Bit](https://docs.fluentbit.io/manual/pipeline/filters/grep):

```ini
[FILTER]
    Name   grep
    Match  kube.inkwall-system.inkwall-operator*
    Regex  msg ^policy change$
```

## The API server's audit log

The [Kubernetes audit log](https://kubernetes.io/docs/tasks/debug/debug-cluster/audit/) stays the
authoritative record: the API server writes it for every request, with its outcome, whatever
happens to the webhooks. This log is the WAF-focused one: only Inkwall's kinds, spec changes only,
with a readable summary of each, for the people who own the policies. Match a line with the API
server's record by the object, the user and the time.

## The control plane

When the cluster is [connected to a control plane](/docs/control-plane/), the operator sends it a
snapshot of every object, with its generation and spec, within 5 seconds of a change. Snapshots
carry no user and no diff: a log line's `generation` is the object's generation in the next
snapshot. In `Managed` mode, changes to the control plane's objects are logged with
`operator: true`; who made them is in the control plane's own audit log.
