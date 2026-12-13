---
title: LLM APIs
description: Declare a policy's paths as LLM APIs, the formats read, the request checks and their rule IDs, token limits, each proxy, a denial SDKs can read, metrics and events, and what a WAF can't do.
order: 4.3
---

From v0.7.0, a policy's `llm` declares paths of its routes as LLM APIs: an OpenAI-compatible server
(vLLM, Ollama, LiteLLM, llama.cpp), a gateway in front of a provider, your own chat application.
Their request bodies are parsed strictly and checked natively, before the rules: the model, the
prompt's size, the number of messages and answers, the output limit, the roles a client sends and
the tools it defines. A failed check is denied with 400 (413 for the size caps) in `Block` mode,
and a [rate limit](/docs/rate-limits/) can count tokens instead of requests. These checks refuse
requests that cost too much before they reach the GPU, and requests that override what your
application controls; they don't detect prompt injection (see
[what a WAF can't do](#what-a-waf-cant-do)). They need engines 0.7.0 or later. The full guide is
[`docs/llm-apis.md`](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/llm-apis.md).

## A first policy

A chat front end whose server adds the system prompt, serving two models, on a policy already in
`Block` mode, its LLM checks logging only while you watch them:

```yaml
apiVersion: waf.inkwall.dev/v1alpha1
kind: WAFPolicy
metadata: {name: chat, namespace: ai}
spec:
  targetRefs: [{group: gateway.networking.k8s.io, kind: HTTPRoute, name: llm}]
  mode: Block
  llm:
    endpoints:
      - paths: ["/v1/chat/completions"]
        format: OpenAIChat
    maxBodyBytes: 1048576            # 1 MiB, the default
    request:
      models: ["llama-3.1-8b-instruct", "qwen2.5-*"]
      maxPromptBytes: 262144
      maxMessages: 256
      maxOutputTokens: 4096
      requireOutputTokens: true
      maxChoices: 1
      clientRoles: [user, assistant]
      tools: {allow: None}
      mode: Detect                   # log first; remove to deny
```

Watch the `llm` events and `inkwall_llm_checks_total` for a few days of real traffic, size the caps
from what you see, and remove `mode: Detect`. `request.mode: Detect` logs failed checks on a
`Block` policy; on a `Detect` policy every check logs, and a rule's verdict wins over a logged
check.

## Endpoints and formats

`endpoints` lists up to 8 groups of paths, each with its format. Paths are exact (`/v1/messages`)
or prefixes ending in `*` (`/openai/deployments/*`), compared in ASCII lower case with one trailing
slash ignored; an exact path wins, then the longest prefix. A path in no endpoint is an ordinary
route. **List every path your server serves an API on**, or those paths get no checks: LiteLLM's
proxy serves chat at `/chat/completions`, `/v1/chat/completions`,
`/openai/deployments/{model}/chat/completions` and `/engines/{model}/chat/completions`, and vLLM
and llama.cpp serve unversioned aliases. Prefer a prefix that covers them, and close the paths you
don't serve at the proxy.

The parser reads only these fields; any other is checked to be valid JSON and skipped:

| `format` | Prompt text | Output limit | Also read |
|---|---|---|---|
| `OpenAIChat` | `messages[].content` (a string, or `text` and `refusal` parts), `tool_calls[].function.arguments`, `function_call.arguments`, `reasoning` (Ollama), `reasoning_content` (vLLM), `refusal`; by `role` | `max_completion_tokens` or `max_tokens` (the larger) | `model`, `n`, `stream`, `tools[]`, `functions[]` |
| `OpenAIResponses` | `instructions` (as `system`), `input` (a string, or items' `input_text` and `output_text` parts, function calls' arguments and outputs), by `role` | `max_output_tokens` | `model`, `stream`, `tools[]` |
| `OpenAIEmbeddings` | `input` (a string, strings, or token arrays, counted 4 bytes a token) | none | `model` |
| `AnthropicMessages` | `system` (a string or `text` blocks), `messages[].content` (a string, `text`, `thinking` and `tool_result` blocks) | `max_tokens` | `model`, `stream`, `tools[]` |

Images, audio and files count toward `maxBodyBytes` only. A request without a body (a `GET`) isn't
checked. A path that can be read more than one way (percent-encoded `/`, `;`, `//`, a dot segment,
fullwidth letters) is checked as every endpoint any of its readings matches.

## The rule sets and these bodies

LLM requests are full of prose and pasted code, which trip the Core Rule Set's SQL injection and XSS
rules; the CRS on a 32 KiB chat history takes about 200 ms. So with `ruleSetBody: Skip`, the
default, the rule sets inspect an endpoint's method, URI, headers and cookies, but neither its
request nor its response body. **This changes what a policy's rules read when you add `llm`**, and
nothing inspects the body's other fields (`user`, `metadata`, your own): if your application reads
them into a database or a page, validate them there, or set `ruleSetBody: Inspect` and accept the
false positives and latency.

`llm.maxBodyBytes` (1 KiB to 10 MiB, 1 MiB by default) replaces `body.maxBytes` on the endpoints,
which are read even with `body.inspect: false`. A longer body gets `body.onOversize`: 413 in
`Block` mode by default. `skip.paths` and `skip.bodyPaths` win, and the webhook warns when they
cover an endpoint.

## The request checks

Each check is off unless set under `request`. They run in this order, and the first failure
decides:

| Check | Rule ID | Status | Fails when |
|---|---|---|---|
| `llm-malformed` | 4800000 | 400 | The body isn't one the parser reads one way ([below](#malformed-bodies)) |
| `llm-model` | 4800001 | 400 | `model` is missing, or not in `models` (exact or a prefix ending in `*`, in ASCII lower case) |
| `llm-max-prompt` | 4800002 | 413 | The prompt's text, every message together, is over `maxPromptBytes` (UTF-8 bytes) |
| `llm-max-messages` | 4800003 | 413 | More messages, input items or embedding inputs than `maxMessages` |
| `llm-max-choices` | 4800004 | 400 | `n` is over `maxChoices` |
| `llm-max-output-tokens` | 4800005 | 400 | The output limit is over `maxOutputTokens`, or absent with `requireOutputTokens` |
| `llm-client-role` | 4800006 | 400 | A message's role isn't in `clientRoles`; `instructions` and Anthropic's `system` are `system`, and an unknown role always fails when `clientRoles` is set |
| `llm-tools` | 4800007 | 400 | The request defines a tool with `tools.allow: None`, or one not in `tools.names` with `Listed` (its name, or a built-in tool's type: `web_search_preview`) |

Inkwall caps but never lowers `max_tokens`. Without an output limit, OpenAI-compatible servers
generate up to the model's maximum, so for public endpoints set `requireOutputTokens` with a cap.

`clientRoles` is the most useful prompt-injection control a WAF has: a chat front end adds the
system prompt on its server, so a client that sends `system` or `developer` is overriding it. Leave
it unset for a gateway whose clients write their own system prompts (an SDK's agent, an IDE).

### Malformed bodies

A body is malformed if it isn't valid JSON or UTF-8, nests deeper than 64, gives a read field
another type (`"max_tokens": "100"`, `"n": 1.5`; `4096.0` reads as `4096`), repeats a read field
in one object, has a key differing from a read one only in case (`Messages`, or a Kelvin sign for
the `k`), escapes a lone UTF-16 surrogate, or has a `Content-Encoding` other than `identity`. A
`null` field is an absent one. Duplicate and case-variant keys are refused because servers disagree
on which one they keep, and an attacker would hide the real prompt in the one Inkwall doesn't read.
The event's `llm.offset` is the byte where parsing stopped. A malformed body a model server accepts
is a parser bug: report it, and exclude 4800000 on its path meanwhile.

### When a check refuses a legitimate request

Raise the cap the event's `llm.check` names, or exclude the check's rule ID on a path or the whole
policy:

```yaml
  exclusions:
    - ruleIDs: [4800005]             # llm-max-output-tokens
      when: {path: /v1/chat/completions}
```

Exclusions narrowed to an argument, a cookie or a header don't apply to the LLM checks. Excluding
4800000 lets malformed bodies through unchecked. Rule sets can't use IDs 4,800,000 to 4,800,999.

## Token limits

LLM cost is in tokens: 60 requests a minute lets one client send 60 × 128k tokens. A
[rate limit](/docs/rate-limits/) with `cost: LLMTokens` counts tokens instead, with the same keys,
answers and `Detect` mode:

```yaml
  rateLimits:
    - name: tenant-tokens
      requests: 200000               # tokens per period
      period: 1m
      cost: LLMTokens
      key: {header: {name: Authorization}}
```

**At request time**, a request that passed its checks takes its estimate from the bucket, or
nothing: its prompt's bytes ÷ 3, rounded up, plus a floor for each part that isn't text, plus its
output limit (or `maxOutputTokens`, or 4,096 when neither is set; embeddings have none), times `n`
for an OpenAI Chat request asking for several choices. Inkwall has no tokenizer: bytes ÷ 3
overestimates English and is close for code and CJK text. A request a check denies isn't charged.

| Part | Floor | Source |
|---|---|---|
| An image (`image_url`, `input_image`, Anthropic's `image`) | 1,600 | Anthropic's vision docs, for the largest image read unscaled (about 1.15 megapixels); OpenAI's high detail counts 1,445 for 2048 × 768 |
| Audio (`input_audio`, a chat message's earlier `audio`) | 1,920 | A minute at 32 tokens a second (Gemini) |
| A file or document (`file`, `input_file`, Anthropic's `document`) | 3,000 | One PDF page at the most Anthropic documents for its text |

The floors are the least such a part costs, not the most: a response's usage settles the rest.

- **A request that references state the server keeps** (a Responses request with
  `previous_response_id`, `conversation` or `prompt`, an `item_reference`, a file by `file_id`,
  a `document` whose `source` is of type `file`, Anthropic's `container_upload`) is charged the
  limit's whole burst, or its estimate when that is more: it passes only on a full bucket, and its
  response's usage refunds what it didn't use.
- **A body that can't be estimated** (cut at the limit, encoded with `llm-malformed` excluded,
  refused by the parser while the checks only log, or not read under `skip.bodyPaths`) is charged
  its `Content-Length` (or `maxBodyBytes`) ÷ 3 plus `maxOutputTokens` or 4,096: about 350,000
  tokens with the default 1 MiB, which a limit with a smaller burst refuses.
- **At response time**, when the policy inspects responses (`spec.responses.inspect: true`), the
  bucket is settled to the input and output tokens the response reports: the difference is
  refunded, or added as debt. A key in debt is refused, 429 with `Retry-After`, before its next
  body is read. A whole response settles by its `usage`; a Server-Sent Events stream by its usage
  events (OpenAI Chat's last chunk with `stream_options: {include_usage: true}`, the Responses
  API's `response.completed`, Anthropic's `message_start` and `message_delta`), each up to
  `responses.maxBytes`. A stream cut before its final usage only adds debt. A `usage` with a
  repeated or case-variant key settles nothing.
- **Without settlement the estimate stands**: through Traefik, with `responses.inspect` off, for a
  whole response cut at `responses.maxBytes`, for one encoded in `br` or `zstd`, for a stream
  through HAProxy, the check endpoint or Traefik, for a usage event longer than
  `responses.maxBytes`, and for an OpenAI Chat stream without `include_usage`. Size the limit from
  `inkwall_llm_tokens_total`.
- **Requests in flight** take their estimates only, and owe the rest as they settle. A debt is owed
  in full, up to an hour of the limit's rate (or two bursts when the window is longer than half an
  hour).

`requests` and `burst` go up to 1,000,000,000 tokens; a burst whose window wouldn't fit the
engine's clock is cut (a billion at 1,000 tokens an hour becomes about 640 million). A token limit
needs `spec.llm`, and its `match.paths` must be the endpoints' paths or under their prefixes.
Limits still count [per engine](/docs/rate-limits/#what-a-limit-means). Key by the client's API
key: `x-api-key` for Anthropic's API, `Authorization` for OpenAI's and most compatible servers. A
key is hashed, never stored. Per-tenant fairness needs a key the client can't choose freely.

## Through each proxy

| Proxy | What to know |
|---|---|
| Envoy Gateway, Istio (ext_proc) | The operator raises the route's buffer to the largest `maxBodyBytes` and sends bodies even with `body.inspect: false`. This is per route, not per path: every path of that HTTPRoute is buffered and sent. Give the LLM API its own HTTPRoute, or a `sectionName` rule |
| Traefik (forward-auth) | The operator's Buffering Middleware sends bodies up to 10 MiB |
| HAProxy (SPOE) | Sends at most `tune.bufsize` less `tune.maxrewrite`, about 15 KiB by default: a longer chat history is oversized. The policy's `Programmed` message names the limit; raise `tune.bufsize` ([HAProxy](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/haproxy.md)) |
| Raw Envoy | Your own configuration's buffer bounds the body ([raw Envoy](https://github.com/inkwall-dev/inkwall/blob/v0.7.0/docs/raw-envoy.md)) |
| The standalone proxy, `/v1/check` | Up to `--max-body-bytes` and the policy's limit |

Buffering the body is the dominant cost for MiB bodies: size `maxBodyBytes` to your real prompts.
Parsing and every check cost about 1 ns a byte (8 µs for 8 KiB, 1 ms for 1 MiB), outside the
evaluation slots the rules use.

## A denial SDKs can read

SDKs expect an error body they can parse. Give the policy an OpenAI-shaped
[`denyResponse`](/docs/denial-responses/):

```yaml
  denyResponse:
    contentType: application/json
    body: '{"error":{"message":"Refused by the gateway (request {{request_id}})","type":"invalid_request_error","code":"inkwall_denied"}}'
```

SDKs retry 429 and 5xx responses, honouring `Retry-After`, but not 400, 403 or 413.

## Metrics and events

The engine counts `inkwall_llm_requests_total` (by `format`), `inkwall_llm_malformed_total`,
`inkwall_llm_checks_total` (by `check` and `action`), `inkwall_llm_tokens_total` (`estimated`,
`settled_input`, `settled_output`) and `inkwall_llm_inspect_seconds`
([monitoring](/docs/monitoring/)). None is labelled by model or policy.

A failed check is a security event with reason `llm` and an `llm` object: the `check`, `format`,
`model` (at most 64 bytes), `message_index` (or the tool's index; -1 for the request or a top-level
field), the `role` for `llm-client-role`, the byte `offset` and `estimated_tokens`. **Events carry
no prompt text**: the offset and index find it in your own logs. With `ruleSetBody: Inspect`, rule
matches in an endpoint's bodies are logged without a snippet too.

`inkwallctl explain request <request-id>` names the check, its cause and fix, and suggests an
exclusion of its rule ID on the path (never `llm-malformed`'s); `inkwallctl tune` suggests them for
many events, and `inkwallctl explain policy` lists a policy's endpoints, checks and token limits
([testing rules](/docs/testing-rules/)).

## What a WAF can't do

Inkwall sees the HTTP exchange, not the model, the retrieval store or the tools your application
runs. Against the [OWASP Top 10 for LLM Applications 2025](https://genai.owasp.org/llm-top-10/):

| Risk | What these checks do | What they can't, and who should |
|---|---|---|
| LLM01 Prompt injection | Refuse client-sent `system` and `developer` messages where your server adds its own | Anything in user text, indirect injection through documents or tools: your application (least privilege, untrusted-content boundaries, a guard model) |
| LLM06 Excessive agency | Refuse client-defined tools, or allow only listed names | What a tool may do, approvals for dangerous actions: your application |
| LLM08 Vector and embedding weaknesses | Cap embedding inputs and bytes | Poisoned documents, cross-tenant retrieval: the retrieval layer |
| LLM10 Unbounded consumption | Cap the body, prompt, messages, choices and output limit; require one; allow only some models | Exact token counts, cost per provider, GPU queueing: the serving layer |
| LLM02, LLM03, LLM04, LLM05, LLM07, LLM09 | Nothing yet | Data, models and output handling: the application and its owners |

## Upgrading and rolling back

Upgrade the chart first, then the engines. An engine before 0.7.0 ignores `llm`: it checks none of
these requests, and its rule sets read their bodies up to `body.maxBytes` (64 KiB by default), so a
longer chat history gets `body.onOversize`, 413 in `Block` mode. While one runs a policy with `llm`,
the policy is `Enforced=False`, reason `EnginesOutdated`, naming `spec.llm`. Rolling the operator
back below 0.7.0 drops the field.
