---
title: gRPC
description: What the engine inspects in a gRPC call, reading the text in its messages, reading them with their schema, long streams one message at a time, the server's messages, how a denied call is answered, gRPC through the standalone proxy, and refusing gRPC where none is served.
order: 5.7
---

gRPC calls are inspected on their path, query and metadata, through every proxy. From v0.4.0, a
policy can have the text in their messages inspected too, a denied call is answered as gRPC
(status 7, `PERMISSION_DENIED`), and gRPC-Web text calls are inspected as gRPC calls. From v0.5.0,
the standalone proxy speaks gRPC, and a policy can refuse gRPC on routes that serve none. From
v0.6.0, through Envoy, a call's messages can be inspected one at a time as they arrive, so long
streams and bidirectional calls work in `Block` mode, and what the server sends back can be
inspected too. From v0.7.0, messages can be read with their schema, so fields are read by their
types and named by their paths. Before
v0.3.1, the Core Rule Set denied every gRPC call in `Block` mode and logged it in `Detect` mode. The
full guide is [`docs/grpc.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/grpc.md).

## Which requests are gRPC calls

A request is a gRPC call when all of these hold:

- it is a `POST`;
- it has one `Content-Type`, and that is `application/grpc`, `application/grpc+proto`,
  `application/grpc-web`, `application/grpc-web+proto`, `application/grpc-web-text` or
  `application/grpc-web-text+proto` (in any case, with or without parameters);
- its body is a sequence of gRPC messages, each a 5-byte prefix (a compressed flag of 0 or 1 and a
  4-byte length) and that many bytes, checked as far as `body.maxBytes` goes. A gRPC-Web text body
  is those messages in base64, decoded first (from v0.4.0).

Any other request is inspected as before, whatever its `Content-Type` says: gRPC with another
codec (`application/grpc+json`), or a gRPC-Web text body that isn't base64 of gRPC messages. The
Core Rule Set denies those in `Block` mode, as any content type it doesn't know (rule 920420).

## What is inspected

- **Inspected**, as in any request, by the policy's rules and exclusions: the method, the path
  (`/package.Service/Method`), the query, and the headers, which carry the call's metadata. An
  attack there is denied as anywhere else. Metadata whose key ends in `-bin` is base64, which rules
  don't decode.
- **Not inspected by default**: the messages. They are binary protobuf, which text rules can't
  read, unless the policy sets `body.grpcMessages: Inspect` ([below](#inspecting-the-messages)).
- **Allowed**: the call's content type, which the Core Rule Set doesn't list (rule 920420).

## Inspecting the messages

From v0.4.0, a policy can have the text in the messages inspected:

```yaml
spec:
  body:
    grpcMessages: Inspect   # default: Skip
```

(The engine's flag, without the operator: `--grpc-messages inspect`.)

- **What is read:** the body, up to `body.maxBytes`, as gRPC messages, each read as protobuf
  without its schema. A field whose bytes are UTF-8 is text (a control character read as a space);
  a nested message is read as one, down to 16 levels, and so is a group (proto2 `group`, editions
  `DELIMITED`) from v0.6.2, v0.5.5 and v0.4.4
  ([GHSA-78c8-6gh2-87hw](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-78c8-6gh2-87hw));
  a binary field gives its runs of readable characters. From v0.6.3, v0.5.6 and v0.4.5, a UTF-8
  field that also parses as a nested message whose tags, lengths and numbers are all blank is read
  as one piece of text too
  ([GHSA-vg43-8vv5-x822](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-vg43-8vv5-x822)),
  and groups are read in linear time, inside the evaluation slots and deadline
  ([GHSA-w6pv-4769-xr6f](https://github.com/inkwall-dev/inkwall/security/advisories/GHSA-w6pv-4769-xr6f)).
  `grpc-encoding: gzip` is decompressed, up to 1 MiB per call.
- **What the rules see:** each text field as a form argument named by its field numbers (`2.1` is
  field 1 of the message in field 2). An attack in a field is denied as in a form, and an exclusion
  names one as any argument (`when: {argument: "2.1"}`).
- **What can't be read** (a message cut at `body.maxBytes`, another compression, not protobuf,
  more than 4,096 text fields) is handled as an oversized body, by `body.onOversize`.
- **False positives:** random binary bytes are sometimes printable, and a short run of them can
  match a rule: about 1 message in 10,000 with four short random `bytes` fields, at paranoia level
  1, and none in the real protobuf messages measured. That is why it is off by default: turn it on
  in `Detect` mode first, and add exclusions for binary fields that match before `Block`.

An engine before 0.4.0 ignores the field: the policy is `Enforced=False` (`EnginesOutdated`) while
one runs it.

## Messages with their schema

From v0.7.0, a policy that inspects messages can read them with their schema: the
[descriptor set](https://protobuf.dev/programming-guides/techniques/#self-description) of the
application's `.proto` files. Fields are then read by their types and named by their paths
(`ARGS:user.name`), not guessed and named by numbers (`ARGS:3.1`):

```sh
buf build -o orders.binpb                # or, with protoc:
protoc --include_imports --descriptor_set_out=orders.binpb orders/v1/*.proto
kubectl create configmap orders-schema --from-file=orders.binpb
kubectl label configmap orders-schema waf.inkwall.dev/rules=true
```

```yaml
spec:
  body:
    grpcMessages: Inspect # needed: a schema doesn't turn message reading on
    grpcSchema:
      configMapRef: {name: orders-schema, key: orders.binpb}
```

- **The ConfigMap** is in the policy's namespace, labeled `waf.inkwall.dev/rules=true` as a rule
  set's is, and holds the set in `binaryData`, raw or gzipped: at most 1 MiB, 8 MiB gunzipped. The
  set must include its imports (`buf build` does; `protoc` with `--include_imports`). One set per
  policy: for several services, build one set from all of them.
- **The operator** compiles the set into the signed bundle; engines never parse descriptors and
  never fetch anything. A set that doesn't compile makes the policy `Accepted=False`
  (`InvalidGRPCSchema`), and its previous version stays in force; a missing ConfigMap or key is
  `InvalidRef`. Engines before 0.7.0 read every message without the schema, and the policy is
  `Enforced=False` (`EnginesOutdated`).
- **The method** is the call's path (`/orders.v1.Orders/Create`): its input type reads every
  message of the call, buffered or [one at a time](#long-streams-one-message-at-a-time). A method
  the set doesn't describe is read without the schema, never denied for it.
- **Each field by its type:** a `string` is text, whatever its bytes; a `bytes` field is text when
  it is UTF-8 of at least 8 bytes and at least 90% printable, and otherwise gives its runs of at
  least 12 readable characters only; numbers, enums and bools give nothing; nested messages, map
  entries (`labels.key`, `labels.value`) and groups are read by their types, down to 16 levels. A
  `google.protobuf.Any` is read as the type its `type_url` names when the set has it.
- **Every occurrence is read**, a field sent twice and each member of a `oneof`, within limits: a
  message nested over 16 levels, with over 4,096 text fields, or too costly to read (64 bytes read
  per byte of the message, or over 4 times its size in text) gets `body.onOversize`. A short
  `bytes` field gives nothing, so text kept in one is best declared `string`.
- **What the set doesn't describe is still read**, without it, and named by its number under its
  parent (`user.7`). `inkwall_grpc_unknown_fields_total` counts such fields: a rising count means
  the set is older than the application.
- **Names** are the proto field names joined by dots, without indexes: every element of `items`
  gives `items.sku`, so one exclusion covers them all (`when: {argument: items.sku}`).

**Moving a policy to a schema** changes the names its exclusions match: `when: {argument: "3.1"}`
no longer matches once that field is `user.name`. Put the policy in `Detect` mode, add the schema,
read the events, rewrite the exclusions by name, then go back to `Block`. The webhook warns of an
exclusion whose argument is only digits and dots on a policy with a schema.

**False positives.** With the schema, `bytes` fields no longer give short runs of random bytes: in
100,000 messages of four random 1 to 24 byte `bytes` fields, none was denied (without the schema,
about 1 in 5,000 is). Turn it on in `Detect` mode first all the same; the design and the
measurement are in
[design 0013](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/design/0013-grpc-schemas.md).

## Long streams, one message at a time

From v0.6.0, through Envoy (Envoy Gateway, Istio, raw Envoy), a policy can have each message
inspected on its own as it arrives, instead of the body Envoy buffers:

```yaml
spec:
  body:
    grpcMessages: Inspect
    grpcStreams: PerMessage # default: Buffer
```

(The engine's flags, without the operator: `inkwall-engine ext-proc --grpc-messages inspect
--grpc-streams per-message`, with Envoy's filter set to `allow_mode_override: true`; the operator
sets it on the routes of such policies.)

- **The call is decided on its path and metadata**, and reaches the application at once; each
  message is then inspected as it completes, with the policy's rules and exclusions, up to
  `body.maxBytes`. Long client streams and bidirectional calls work, however long they last.
- **In `Block` mode** each message is held until it is inspected. A denied one ends the call with
  its gRPC status and the request ID; the application never gets it nor any message after it.
  **In `Detect` mode** each message is forwarded at once, and a flagged one logged with
  `stream_event`, its index in the call.
- **Why it is opt-in:** the messages before a denied one have already reached the application,
  which may have acted on them. Choose `PerMessage` for routes with long client streams or
  bidirectional calls, whose application already handles calls that fail midway, and keep
  `Buffer` elsewhere.
- **Cost:** each message is one evaluation, through the engine's admission control and the
  policy's `timeout`: a flood of messages is shed with the failure mode (`UNAVAILABLE` in `Block`
  mode by default), never queued.

Through Traefik, HAProxy and the standalone proxy, which buffer the body, `PerMessage` inspects it
as `Buffer` does. An engine before 0.6.0 ignores the field: the policy is `Enforced=False`
(`EnginesOutdated`) while one runs it.

## Server messages

From v0.6.0, through Envoy, what a gRPC server sends back can be inspected for data leaks (a SQL
error, a stack trace), when the policy inspects responses and their streams:

```yaml
spec:
  responses:
    inspect: true
    streams: Inspect
```

- **Each message** of a response, unary or a server stream, is inspected on its own as it comes,
  its text read as a request's is, with the response rules (the Core Rule Set's 95x data leakage
  rules and your phase 3 and 4 rules). In `Block` mode a leaking one ends the call: the client
  gets the messages before it, and the call fails.
- **The call's status message** (`grpc-message`), where a server's error text goes, is inspected
  too, as one more event. When the server answers with an error and nothing else, a leak there is
  replaced by the engine's denial (`PERMISSION_DENIED`, with the request ID); when it comes in the
  trailers after messages, the call ends before the client gets the status.

Binary fields in a response can match a rule as a request's can: turn it on in `Detect` mode first.
gRPC-Web responses aren't inspected this way, and Traefik never shows the engine a response.

## Denied calls

A denied call is answered as gRPC: status 7 (`PERMISSION_DENIED`) and a message with the request
ID, which finds the call's security event in the engine's log. A call the engine can't inspect in
time and denies gets 14 (`UNAVAILABLE`), and an oversized body gets 8 (`RESOURCE_EXHAUSTED`).

| Proxy | HTTP status of a denied call |
|---|---|
| Envoy Gateway, Istio, raw Envoy | 200, with the gRPC status in the headers |
| The engine's reverse proxy, with `--h2c` and `--upstream-h2c`, or over TLS ([below](#through-the-standalone-proxy)) | 200, with the gRPC status in the headers |
| HAProxy, with `haproxy.cfg`'s gRPC rules | 200, with the gRPC status in the headers |
| Traefik | 403, with the gRPC status in the headers |

Traefik's ForwardAuth denies only on an answer other than 2xx, so the HTTP status stays 403 there.
Envoy counts a denied gRPC call as HTTP 200 in its access log and metrics, as any gRPC error; the
engine's security events count it as a denial. Since 0.5.0, the end-to-end tests cover gRPC
through Istio too.

## Streaming calls

Unary, server-streaming and client-streaming calls work. A call is held until the client has sent
its whole request, or as much as the proxy buffers:

- **Envoy Gateway and Istio**, in `Block` mode, hold the call until the client ends its side or the
  body fills Envoy's buffer. A bidirectional call whose client waits for the server before ending
  its side stalls. Since 0.6.0, set `body.grpcStreams: PerMessage` for such routes
  ([above](#long-streams-one-message-at-a-time)); or `body.inspect: false`, so Envoy doesn't hold
  the body and only the headers are inspected.
- **HAProxy** sends a body only with `option http-buffer-request`, up to its buffer (about 15 KiB by
  default): a call is held the same way, and a message past the buffer is an oversized body.
- **Traefik** reads the whole body before asking the engine, whatever the policy says, and refuses
  bodies over 10 MiB + 1 (413; 401 before Traefik v3.7, over 10 MiB). Bidirectional calls stall
  there too, with `PerMessage` or not.
- **The standalone proxy** reads up to `--max-body-bytes` of the body before it decides, then
  streams the rest: a call is held as through Envoy Gateway, and a bidirectional call whose client
  waits for the server stalls unless its path is in `--skip-body-paths`.

## Through the standalone proxy

gRPC needs HTTP/2 from the client to the server. Since v0.5.0, `inkwall-engine proxy` speaks it on
both sides when asked:

```sh
# Cleartext, as most in-cluster gRPC clients and servers:
inkwall-engine proxy --h2c --upstream http://grpc-server:50051 --upstream-h2c --mode block
# TLS, with the server's certificate from a private CA:
inkwall-engine proxy --tls-cert tls.crt --tls-key tls.key \
    --upstream https://grpc-server:50051 --upstream-ca ca.crt --mode block
```

HTTP/1.1 clients still work on the same listener, and streamed responses pass to the client as
they come. `--read-timeout` (60 s by default) bounds each call's request side: for long-lived
streaming calls, raise it or set it to `0`.

## If you serve no gRPC

A request that only claims to be gRPC, to get a JSON or form body past the rules, is inspected in
full: such a body doesn't start with a message prefix. An application that isn't gRPC but reads any
body however it is labelled could still get a body made to look like gRPC messages. If your routes
serve no gRPC, deny gRPC on the policy (since v0.5.0):

```yaml
spec:
  body:
    grpc: Deny
```

A request with a gRPC or gRPC-Web content type (`application/grpc`, `application/grpc+json`,
`application/grpc-web`, `application/grpc-web-text`...) is then denied before any rule, whatever
its body, with reason `grpc`: 403, or the gRPC status `PERMISSION_DENIED` to a gRPC client. In
`Detect` mode it is logged. Other content types, and the paths in `skip.paths`, are unaffected, and
`inkwallctl test --policy` applies it too. An engine before 0.5.0 ignores the field: the policy is
`Enforced=False` (`EnginesOutdated`) while one runs it.
