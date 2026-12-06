---
description: "Card runs for dsh-meridian: card.json discovery, form-to-prompt assembly, per-run workspaces, durable run records, and the meridianCards Remote for hosts composing a government-affairs Web surface."
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-cards

English | [中文](README.zh.md)

## Summary

A card is a `card.json` beside a skill: a title, a form (`text`, `textarea`, `select`, `dir`, `file`, `files` fields), a prompt template with `{{key}}` placeholders, and optionally a JSON Schema the run's `output/result.json` must satisfy. Submitting a card becomes one ordinary root Session whose working directory is a fresh `<runsRoot>/<runId>/` holding the decoded uploads under `inputs/` and an empty `output/`. The plugin records every run in the `meridian_runs` storage domain (`ctx.meridianRuns`) and exposes cards and runs to the browser as the `meridianCards` Remote. The output-contract plugin settles the run status afterwards.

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

Mount the plugin beside `agents`, `agentDefaultModel`, `storageDomain`, and `workspaceRegistry`; `agentPresets` and `sessionTitle` are used when present. The `dsh-meridian-app` bundle does this for the `meridian` profile.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-meridian-cards'
```

| Field | Default | Meaning |
|---|---|---|
| `includeBuiltinCards` | `true` | Scan the cards shipped beside the `dsh-meridian-skills` assets first. |
| `userCardsRoot` | `<DSH_HOME>/meridian/cards` | Directory of user-authored cards: one folder per card holding `card.json`. |
| `cardRoots` | `[]` | Extra absolute roots scanned after the user root. |
| `runsRoot` | `<DSH_HOME>/meridian/runs` | Directory that receives one working directory per run. |

The first root that supplies an id wins. A card whose `card.json` is unreadable or invalid is logged and skipped, never fatal.

### Remote methods (`ctx.remote.meridianCards`)

| Method | Returns | Notes |
|---|---|---|
| `list()` | `CardSummary[]` | Every card without its template; `hasContract` says whether a contract exists. |
| `get(cardId)` | `CardDef` | `gateway/bad-request` when unknown. |
| `run({ cardId, values, files })` | `{ runId, sessionId }` | `files` carry base64 bytes per field key; their names replace the field values as `inputs/<name>`. Validation failures (`未知卡片`, `必填字段缺失`, `模板中出现未知字段`, `只接受一个文件`) are `gateway/bad-request` and create nothing. |
| `listRuns()` | `RunRecord[]` | Newest first. |

### Run records (`ctx.meridianRuns`)

`get(runId)`, `bySession(sessionId)`, `list()`, `put(record)`, `update(runId, { status, attempts, endedAt, error })`, `delete(runId)`. Every write emits `meridian/run-changed`. On activation, a record still `running` whose Session has no live Agent becomes `interrupted`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`run` validates the form first (`assemblePrompt` over `applyFileValues`), so an invalid submission touches nothing. It then creates the run directory and writes the uploads, creates or reuses the Workspace at that directory, resolves the default Agent preset and model, creates the Agent with `meta.cwd` set to the run directory, attaches the Session to the Workspace, renames the Session after the card, stores the run record, and enqueues the first user message through `agent.followup`. A failure after the directory exists is undone in reverse (record, Workspace attachment, Agent, directory), each step logging instead of throwing.

| File | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry, `MeridianCardService` (`meridianCards` Remote), launch and rollback. |
| [`src/paths.ts`](src/paths.ts) | Card search roots and run-directory location. |
| [`src/card-schema.ts`](src/card-schema.ts) | `card.json` validation and the list-row projection. |
| [`src/registry.ts`](src/registry.ts) | Ordered root scanning. |
| [`src/assemble.ts`](src/assemble.ts) | Template interpolation, the skill gesture line, and the contract tail. |
| [`src/run.ts`](src/run.ts) | Run directory layout, upload naming, file-field substitution. |
| [`src/run-store.ts`](src/run-store.ts), [`src/domain.ts`](src/domain.ts) | The `meridian_runs` domain and its service. |
| [`src/types.ts`](src/types.ts), [`src/client.ts`](src/client.ts) | Client-safe vocabulary. |
| — | No runtime invariant companion is published; the run store is the only mutable state and the storage domain validates it at the durable boundary. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Bundled skills](../meridian-skills/README.md) — the cards' skill bodies and built-in `card.json` files.
- [Output contract](../meridian-output-contract/README.md) — how a run's status is settled.
- [Cards page](../meridian-client-ui-cards/README.md) — the browser half.
- [API Gateway](../../../docs/api-gateway.md) — how Remote methods reach the browser.

-----

<a id="model-experience"></a>
## Model Experience

### The first user message of a card run

#### What the model sees

One ordinary user message (`source.kind: 'user'`) enqueued by `agent.followup` when a run starts. Its first line is `/<card-id>`, which `dsh-tool-skill` recognizes as a user skill gesture and answers by injecting the card's skill body; the rest is the card's `promptTemplate` with every `{{key}}` replaced by the submitted value, file fields replaced by `inputs/<name>` paths, and, when the card declares an `outputContract`, the contract tail below appended after a blank line with the schema pretty-printed in between.

##### Verbatim text of the contract tail

```markdown
完成任务后，必须把结构化结果写入 output/result.json，符合以下 JSON Schema：
<JSON.stringify(outputContract, null, 2)>
所有产出文件写入 output/ 目录。
```

#### Token effect

Conditional on a card run: one user message whose size is the template plus the submitted values plus the pretty-printed contract. Nothing is added to the system prompt.

#### KV Cache effect

Append-only: the message is the first turn of a fresh Session and is never rewritten. The skill body it triggers is appended by `dsh-tool-skill` at that plugin's insertion point.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Inline uploads** — files travel base64-encoded inside the `run` request rather than through the streaming upload route, because that route stages files in an existing Session and the run's Session is created by `run` itself. Very large uploads are therefore bounded by the request size.
- **No browser push** — `meridian/run-changed` is a Host event only; the forwarded-event allowlist lives in `dsh-api-remotes`, so the Cards page re-reads `listRuns` on Session status changes instead.
- **Cards are files** — there is no card editor, AI drafting, or zip import in this phase; author cards as folders under `userCardsRoot`.
- **Single default preset** — every run uses the default Agent preset and model; per-card model hints (`recommendedTier`) are displayed, not enforced.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
