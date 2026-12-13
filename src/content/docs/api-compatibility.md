---
title: API compatibility
description: What may change in the waf.inkwall.dev API between releases, how a change is announced, what v1.0.0 will freeze, and the names that stay.
order: 10.5
---

What may change in Inkwall's Kubernetes API (`waf.inkwall.dev`) from one release to the next, how a
change is announced, and what v1.0.0 will freeze. It is a draft for
[#64](https://github.com/inkwall-dev/inkwall/issues/64): it applies from v0.7.0, and v1.0.0 makes
it binding. The full guide is
[`docs/api-compatibility.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/api-compatibility.md).

## Scope

It covers what users write and what tools read: the kinds `WAFPolicy`, `WAFRuleSet`,
`ClusterWAFRuleSet`, `WAFIPList` and `InkwallConfig` (their fields, defaults, validation, list
semantics and status conditions, with their types and reasons), and the labels and annotations
users set or read: `inkwall.dev/source`, `waf.inkwall.dev/inject`,
`waf.inkwall.dev/rotate-signing-key` and `waf.inkwall.dev/rules`.

It doesn't cover the policy bundle's format, the operator's flags, metrics, or condition messages:
those say what to do, and change to say it better. Scripts should test a condition's type, status
and reason, never its message.

## Before v1: v1alpha1

`v1alpha1` may still change, but not by surprise:

- **Additions** can come in any minor release: a new optional field, a new kind, a new enum value
  where the field says the set may grow.
- **Deprecations** keep the old field working for at least one minor release: its description
  starts with `Deprecated:`, the webhook warns when it's set, and the operator prefers the new
  field when both are set. Setting both to contradicting values is refused.
- **Tightenings** (validation that would refuse objects stored today) first ship as webhook
  warnings. The schema enforces them only at v1, whose Kubernetes floor (1.31,
  [#720](https://github.com/inkwall-dev/inkwall/issues/720)) has
  [validation ratcheting](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/#validation-ratcheting).
- **Removals** of a field that does something wait for v1.
- **Behaviour** of an existing object doesn't change on an upgrade unless the release notes say so
  in [Upgrading](/docs/upgrading/). Static defaults move into the API with the values that applied
  before: `timeout` (250ms) and `responses.streams`. The body and response limits don't, so an
  engine's `--max-body-bytes` still applies to the policies that set none.

## From v1

From v1.0.0, within `v1`:

- fields, enum values, defaults, list types and condition types aren't removed or renamed, and a
  field's meaning doesn't change;
- validation doesn't get stricter;
- the engine's defaults for what a policy leaves unset don't change: the request and response body
  limits (64 KiB) and the inspection timeout (250ms);
- new optional fields, kinds and enum values may come in minor releases; an enum documented as an
  open set (`status.signingKey.phase`, condition reasons) may get values, so clients should handle
  unknown ones;
- a field can be deprecated, with a warning, but stays until a `v2`, served next to `v1` with
  conversion.

## How a change is announced

Every change to the API is in the release's section of [Upgrading](/docs/upgrading/), with what to
do. A deprecation also appears in the field's description (`kubectl explain`) and as a warning from
`kubectl apply`, and gets its own entry in the v1.0 upgrade preflight.

## Getting to v1

v1.0.0 serves `v1` as the storage version next to `v1alpha1`:

- **WAFPolicy** gets a conversion webhook for the fields that move: the binding-level CRS settings
  go under `ruleSets[].crs`, `ruleSets[].ref.namespace` is dropped, and `ipLists.allow` and `deny`
  items become `{kind, name}` references.
- **InkwallConfig, WAFRuleSet, ClusterWAFRuleSet and WAFIPList** use `conversion: None`: their `v1`
  is `v1alpha1` without the ignored or deprecated fields. A conversion webhook on the
  `InkwallConfig` would make `spec.suspend`, the emergency switch, depend on the operator.
- **A preflight** lists objects that still use deprecated fields, and the upgrade stops until
  they're moved; it doesn't rewrite them, since a GitOps tool would put them back. It refuses, for
  example, `InkwallConfig.spec.engine.jsonDenials` (use `denialFormat`), a policy whose
  `ref.namespace` names another namespace, and repeats in the lists `v1` makes sets or maps (a path
  twice in `skip.paths`, an ID twice in `ruleIDs`, a CIDR twice in a `WAFIPList`). They warn today.
- **Storage migration**: after the upgrade, every object is rewritten once in `v1`, and `v1alpha1`
  is removed from the CRDs' `status.storedVersions`.

The promotion is tracked on the [roadmap](/docs/roadmap/).

## Naming decisions

Names that look inconsistent, and stay:

- **`spec.source.seclang`**, not `secLang`: SecLang is the name of one language, and renaming the
  field would break every rule set for nothing.
- **`builtin: crs-v4`**, the only enum value that isn't CamelCase: it names a rule set, like a
  package identifier.
- **The `inkwall.dev/source` label**, while the annotations are `waf.inkwall.dev/*`: every object
  the control plane wrote carries it, and the webhooks' selectors match it.
- **`bootstrapMode: AllowAll | DenyAll`, `failureMode: Open | Closed`, `onOversize: Allow | Deny`**
  answer different questions (an engine without any policy, a request not inspected in time, a
  body over the limit), and renaming `bootstrapMode` would need an `InkwallConfig` conversion
  webhook, which it must not have.
- **`engine.policyMetrics`** stays a bool; a `metrics` block can be added next to it later.
- **Custom denial responses** are `spec.denyResponse`, not `spec.response`, which would read as a
  typo of `spec.responses` (response inspection).
