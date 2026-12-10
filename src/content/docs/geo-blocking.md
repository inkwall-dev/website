---
title: Geo blocking
description: Deny clients by country or let only some countries in, the client IP it depends on, the country database and how the operator gets it, unknown and private addresses, where geo runs, status, metrics and personal data.
order: 4.2
---

From v0.7.0, a policy's `geo` denies clients by country, or lets only some countries in. A denied
client gets `403 Forbidden` (reason `geo-deny`) before the skipped paths, the rate limits and the
rules. It needs a country database, which you provide, and engines 0.7.0 or later. Geo is only as
right as the client IP the engine resolves, so set that up first and run the policy with
`geo.mode: Detect` before you enforce it. The full guide is
[`docs/geo-blocking.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/geo-blocking.md).

## First, the client IP

The engine looks up the country of the client IP it resolves ([client IP](/docs/client-ip/)). Two
ways it goes wrong:

- **Every client looks like the load balancer.** Its address is usually private, and geo never
  denies a private address, so geo does nothing. The `private` lookups of
  `inkwall_geo_lookups_total` show it, and the `InkwallGeoClientIPPrivate` alert fires when more
  than half the lookups are private for 15 minutes. If the load balancer's address is public,
  every request gets its country instead.
- **Clients choose their address.** A trusted proxy prefix that is too wide lets a client send its
  own `X-Forwarded-For` and pick its country. The webhook warns of a prefix that trusts every
  address.

Apply the policy with `geo.mode: Detect`, and check the `client_ip` and `country` of a few of its
events before you remove `mode`.

## The database

Inkwall ships no country database. Use a [MaxMind DB](https://maxmind.github.io/MaxMind-DB/)
(MMDB) whose records have `country.iso_code`:

- **MaxMind GeoLite2-Country** (free, with an account) or **GeoIP2-Country**; the City editions
  work too. [GeoLite2's EULA](https://www.maxmind.com/en/geolite2/eula) asks you to move to an
  update within 30 days of its release, which the `Stale` reason and its alert help with, and
  limits sharing the data with third parties ([personal data](#personal-data)).
- **DB-IP's IP to Country Lite**, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
  which needs attribution.
- A compatible database of your own, with `country.iso_code` (or `registered_country.iso_code`).

Keep it current: ranges move every week. MaxMind's
[`geoipupdate`](https://github.com/maxmind/geoipupdate) downloads GeoLite2 twice a week; DB-IP
publishes monthly.

Only the operator reads the database. It compiles it into a **country table** (about 2 to 3 MB
compressed) and sends it to the engines on the stream they already have; engines never see the
database or the vendor's credentials. A new database reaches every engine without a restart.

## Give the operator the database

```yaml
apiVersion: waf.inkwall.dev/v1alpha1
kind: InkwallConfig
metadata: {name: default}
spec:
  geo:
    database:
      file: /var/lib/inkwall/geo/GeoLite2-Country.mmdb
      # or
      # secretRef: {name: geo-db, key: country.mmdb}
```

- **`file`**: a path under `/var/lib/inkwall/geo/` in the operator's pod, polled every minute.
  Replace the file by a rename (as `geoipupdate` does), not by writing over it. The chart mounts it
  in one of two ways:
  - `geo.geoipupdate.enabled: true` runs `geoipupdate` beside each operator replica, with the
    account ID and license key from a Secret (`geo.geoipupdate.secretName`, keys `account-id` and
    `license-key`). The pod needs HTTPS egress to MaxMind, which the chart's NetworkPolicy opens
    (`geo.geoipupdate.egressCIDRs`, every address by default). The sidecar doesn't get the
    operator's ServiceAccount token, and its image is pinned by digest, but the NetworkPolicy
    applies to the whole pod: narrow `egressCIDRs` to your egress proxy where you can, or use
    `geo.volume`.
  - `geo.volume`: any volume you fill yourself, such as a PVC or an image volume. Either of the two
    operator replicas can lead, so a shared PVC needs `ReadOnlyMany`.
- **`secretRef`**: a key of a Secret in the operator's namespace, raw or gzipped. A Secret holds at
  most 1 MiB, too little for a full country database: for small custom databases and tests.

The InkwallConfig's `GeoDatabaseReady` condition says whether it worked ([status](#status)).

## A first policy

Deny two countries, logging only while you watch it:

```yaml
apiVersion: waf.inkwall.dev/v1alpha1
kind: WAFPolicy
metadata: {name: shop, namespace: shop}
spec:
  targetRefs: [{kind: Ingress, name: shop}]
  mode: Block
  geo:
    deny: [RU, KP]
    mode: Detect
```

Its events (reason `geo-deny`, action `log`) and `inkwall_geo_denied_total{action="log"}` show what
`Block` would deny. Remove `mode` to deny. Or let only some countries in:

```yaml
  geo:
    allow: [DE, AT, CH]
    unknown: Deny
```

**An allow list isn't "only these countries".** Private addresses always get through geo, and so do
public addresses with no country unless you set `unknown: Deny`. The webhook warns of an allow
list with `unknown: Allow`.

## Fields

| Field | Default | Meaning |
|---|---|---|
| `deny` | | Countries whose clients are denied: 1 to 250 codes |
| `allow` | | The only countries whose clients get through geo: 1 to 250 codes |
| `unknown` | `Allow` | A public address the database has no country for: `Allow` or `Deny` |
| `mode` | the policy's | `Detect` logs what geo would deny, on a `Block` policy too |

Exactly one of `deny` and `allow`. Codes are upper-case
[ISO 3166-1 alpha-2](https://www.iso.org/iso-3166-country-codes.html): the United Kingdom is `GB`,
not `UK`, and the EU isn't a country. The webhook warns of an unassigned code (`XK`, Kosovo, is
accepted). Unlike `ipLists.allow`, which skips inspection, a client in an allowed country is only
not denied by geo: its requests still go through the rate limits and the rules.

## Unknown and private addresses

| The client's address | What geo does |
|---|---|
| A country in the database | Denies it or not, per the list |
| Private (loopback, link-local, RFC 1918, RFC 4193, CGNAT `100.64.0.0/10`), unspecified, or no client IP | Nothing: never denied by geo |
| Public, no country (`unknown`) | Per `unknown`: allowed by default |

A record's country is its `country.iso_code`, else its `registered_country.iso_code`; `ZZ` means
none. `unknown` defaults to `Allow` because the public addresses with no country are mostly new
ranges, and denying them would deny real users after a database update. Private addresses pass
because a client IP hidden by the load balancer shows up as one, and denying them would take the
site down. For a strict allow list, set `unknown: Deny`, list your private ranges in
`ipLists.deny` if no client should come from them, and watch the `private` and `unknown` lookups of
`inkwall_geo_lookups_total`.

## Where geo runs

1. IP lists: a denied client gets `403 ip-deny`; an allowed one skips inspection, geo included,
   so a partner in a denied country can be let in this way.
2. **Geo.** In `Block`: `403 geo-deny`, on the skipped paths too. The rate limits don't count the
   request, and the rules don't run.
3. Skipped paths.
4. Rate limits.
5. The rules.

In `Detect`, the request goes on: if nothing else decides, the verdict is `log` with reason
`geo-deny`; if the rules match, their event wins. On a skipped path, `Detect` logs `geo-deny`
rather than `skipped`. With several policies on a request, the strictest verdict wins.
Suspending inspection (`InkwallConfig.spec.suspend`) suspends geo too.

## Before the country table arrives

- **No table at all** (no database configured or none compiled yet): geo is skipped whatever the
  `failureMode`, and the policy says `Enforced=False`, reason `GeoDatabaseUnavailable`. Applying
  `spec.geo` before the database doesn't take the site down.
- **An engine without the table its bundle names** (started with no cache while the operator is
  unreachable): geo follows the policy's `failureMode`. `Open` skips geo (counted as `no-table`);
  `Closed`, the default in `Block`, answers `503` with reason `geo-unavailable`. A `Detect` geo
  always skips.

An engine waits for the table at startup within `--bootstrap-timeout` (10 s), caches it beside the
bundle, and never turns unready for it later. It keeps the previous table until a new one arrives.

## Status

`GeoDatabaseReady` on the InkwallConfig (only with `spec.geo`):

| Status | Reason | When |
|---|---|---|
| True | `Loaded` | Compiled and published; the message gives the type, build date, ranges and size |
| True | `Stale` | Loaded, but built more than 30 days ago: check the updater |
| False | `NotFound` | The file or the Secret key doesn't exist |
| False | `Invalid` | Not a valid MaxMind DB, or reading it failed or took more than a minute |
| False | `NoCountryData` | No record has `country.iso_code` |
| False | `TooLarge` | Over a bound: 256 MiB of file, 16 MiB from a Secret, a table of 32 MiB |

While it is `False` after a good load, engines keep the last good table. A source older than the
stored table isn't an error; to go back to an older database on purpose, delete the table's
Secrets:

```sh
kubectl -n inkwall-system delete secret inkwall-geo
kubectl -n inkwall-system delete secret -l waf.inkwall.dev/bundle-chunk=inkwall-geo
```

`status.geo` gives the table's hash, database type, build time, ranges and size. On a policy with
`geo`, `Enforced` is `False` with `GeoDatabaseUnavailable` when there is no table or some engines
hold none (with a Warning Event), and `EnginesOutdated` when an engine is older than 0.7.0.
Removing `spec.geo` from the InkwallConfig turns geo off and deletes the table's Secrets.

To see the country the engines give an address, from the table the published bundle names:

```sh
inkwallctl geo lookup 198.51.100.7 2001:db8::1
```

`inkwallctl explain policy` shows a policy's `geo`, and `inkwallctl explain request` an event's
country.

## Metrics, alerts and events

| Metric | Labels | Meaning |
|---|---|---|
| `inkwall_geo_denied_total` | `action`, `country` | Requests geo denied (`deny`) or would have (`log`) |
| `inkwall_geo_lookups_total` | `result` | Lookups: `country`, `private`, `unknown`, `no-table` |
| `inkwall_geo_table_bytes` | | The table's size in an engine's memory |
| `inkwall_geo_table_built_timestamp_seconds` | | The database's build time |
| `inkwall_geo_table_load_failures_total` | | Tables an engine refused |
| `inkwall_operator_geo_table_compressed_bytes` | | The table's size on the operator, compressed |

The chart's [monitoring kit](/docs/monitoring/) has `InkwallGeoDatabaseStale` (built more than 30
days ago, for an hour) and `InkwallGeoClientIPPrivate` (more than half the lookups private, for 15
minutes).

Every security event carries `country` when the engine holds a table: the code, `unknown`, or
empty for a private address. Geo's own events are sampled: the first per policy and country, then
one a minute, with the count in `sampled_count`. The metrics count every request.

## Personal data

An event's `country`, next to its `client_ip`, is personal data. Events go to the control plane
when one is connected, and to your SIEMs when you [export them](/docs/siem-export/): under some
vendors' terms (GeoLite2's among them), that may be sharing the database's data with a third
party. Check yours before connecting.

## Upgrading and rolling back

- Engines before 0.7.0 ignore `geo`: their policies are `EnginesOutdated`, and they get no table.
- Rolling the operator back below 0.7.0 drops geo silently and leaves the `inkwall-geo` Secrets
  behind; delete them as in [status](#status). Roll the CRD back last: an older CRD drops
  `spec.geo` from policies written after that.
