---
description: "Output contract for dsh-meridian card runs: validates output/result.json against the card's JSON Schema when the run's turn stops, steers one corrective retry, and settles the run status."
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-output-contract

English | [中文](README.zh.md)

## Summary

When a card run's turn is about to stop, this plugin reads `<run.cwd>/output/result.json`, checks it against the contract snapshot stored on the run record, and either marks the run `succeeded`, or steers one corrective user message into the same turn so the model rewrites the file with its context intact. A second failure marks the run `incomplete-output`; a run without a contract succeeds as soon as its turn stops. Turn aborts, turn errors, and Agent errors settle the run as `cancelled` or `failed`. Sessions that are not card runs are never touched.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it after `dsh-meridian-cards`, which provides `ctx.meridianRuns`; the plugin also injects `agents`. It takes no configuration.

```yaml
- name: '@deepseek-ai/dsh-meridian-output-contract'
```

### Supported schema subset

`validateResult(contract, value)` is the hand-written JSON Schema subset card authors use: `type` of `object` (`properties`, `required`; extra keys allowed), `array` (`items`), `string`, `number`, `integer`, `boolean`, `null`, plus scalar `enum`, nested to any depth. A node without a recognized `type` asserts nothing beyond its `enum`. Every violation is collected as `<json-path>: <problem>`, for example `$.核减率: expected number` or `$: missing required property "项目名称"`.

### Status settlement

| Event | Condition | Status |
|---|---|---|
| `agent/turn-stopping` | no contract | `succeeded` |
| `agent/turn-stopping` | file valid | `succeeded` |
| `agent/turn-stopping` | file missing, unparsable, or invalid; no retry yet | `attempts` becomes 1, corrective message steered, status stays `running` |
| `agent/turn-stopping` | still invalid after the retry | `incomplete-output` with the violations as `error` |
| `turn/end` reason `aborted` | run still running | `cancelled` |
| `turn/end` reason `error` or `max-tokens`, `agent/error` | run still running | `failed` with the message as `error` |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`agent/turn-stopping` is the serial, awaited boundary at which the model owes no further response; steering there makes the loop run another step inside the same turn, which is why the retry keeps the model's context. `attempts` is written before the steer so a crash between the two cannot loop. The read, parse, and validate steps run inside one try/catch whose failure settles the run as `failed`; a failing `meridianRuns.update` is logged and never thrown into the loop.

| File | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Listeners, the corrective message, and status settlement. |
| [`src/validate.ts`](src/validate.ts) | The JSON Schema subset checker. |
| — | No runtime invariant companion is published; the plugin owns no state beyond what the run store validates. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Cards](../meridian-cards/README.md) — where runs and their contract snapshots come from.
- [Agent lifecycle](../../../docs/agent-lifecycle.md) — `agent/turn-stopping` and `steer`.

-----

<a id="model-experience"></a>
## Model Experience

### Corrective user message after a failed contract check

#### What the model sees

At most once per run, when the first turn ends without a valid `output/result.json`, a user message with `source.kind: 'plugin'`, `plugin: 'meridian-output-contract'` steered into the same turn. Its text is the literal below with the semicolon-joined violation list filled in.

##### Verbatim text of the corrective message

```markdown
output/result.json 缺失或不符合契约：<violations joined by ；>。请修正后重写该文件。
```

#### Token effect

Conditional and capped: one short user message per run, only when the first check fails; its length grows with the number of violations.

#### KV Cache effect

Append-only: the message is appended after the model's first answer and the turn continues; nothing earlier in the request is rewritten.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One retry** — a run gets exactly one corrective step; further repair is left to the user in the Session.
- **Schema subset** — `oneOf`, `$ref`, formats, and numeric ranges are ignored; a contract relying on them validates less than it appears to.
- **File-based signal** — the check reads the file on disk; a result the model prints in chat but does not write counts as missing.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
