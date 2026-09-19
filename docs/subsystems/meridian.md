# Meridian cards

English | [中文](meridian.zh.md)

The meridian subsystem turns a form beside a skill into one ordinary Session and settles that Session's outcome against an output contract. It is a product extension over existing seams — the skill registry, the Agent factory, Workspaces, storage domains, and the Typert Remote gateway — and adds two Host services and one event scope. The [meridian group README](../../packages/meridian/README.md) maps the packages; this page records the shared vocabulary and the service API.

## Cards and runs

A card is a `card.json` in a folder that also holds the skill's `SKILL.md`: an id (the folder name, also the skill name), a title, form fields (`text`, `textarea`, `select`, `dir`, `file`, `files`), a prompt template with `{{key}}` placeholders, and an optional `outputContract` JSON Schema. `CardDef` is the full definition; `CardSummary` is the list row without the template. Both are client-safe JSON declared in [`packages/meridian/meridian-cards/src/types.ts`](../../packages/meridian/meridian-cards/src/types.ts).

A run is one submission of a card. `RunCardRequest` carries the card id, the typed field values, and inline base64 uploads; `RunCardValue` returns the run id and the Session id that executes it. The Session's working directory is `<runsRoot>/<runId>/` with the uploads under `inputs/` and the model's deliverables under `output/`; its first user message starts with the `/<card-id>` skill gesture, continues with the interpolated template, and ends with the contract tail when the card has one.

## Run records

`RunRecord` is the durable sidecar row of one run in the `meridian_runs` storage domain, keyed by run id: card id and title, Session id, working directory, `status`, the contract snapshot, the number of corrective `attempts`, and timestamps. `RunStatus` is `running`, `succeeded`, `failed`, `cancelled`, `interrupted`, or `incomplete-output`. `RunPatch` names the fields a settlement may change: `status`, `attempts`, `endedAt`, and `error`. The store emits `meridian/run-changed` after every durable write; a `running` record whose Session has no live Agent at activation becomes `interrupted`.

## Output contract

At `agent/turn-stopping` the contract plugin reads `output/result.json`, validates it against the record's contract with the hand-written JSON Schema subset in [`packages/meridian/meridian-output-contract/src/validate.ts`](../../packages/meridian/meridian-output-contract/src/validate.ts), and either marks the run `succeeded` or steers one corrective user message (`source.kind: 'plugin'`, `plugin: 'meridian-output-contract'`) into the same turn. A second failure settles `incomplete-output`; turn aborts settle `cancelled`; turn and Agent errors settle `failed`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxmeridiancards--meridiancardservice"></a>

### `ctx.meridianCards` — `MeridianCardService`

Card catalog plus the run launcher exposed as the `meridianCards` Remote.

```ts cordis-catalog
/**
 * List every discoverable card.
 * @returns card rows in root precedence order.
 */
@Remote('list') list(): CardSummary[]

/**
 * Read one full card definition.
 * @param cardId - the card id.
 * @returns the card.
 * @throws {RemoteError} `gateway/bad-request` when no root supplies the id.
 */
@Remote('get') get(cardId: string): CardDef

/**
 * Snapshot every recorded run.
 * @returns run records, newest first.
 */
@Remote('listRuns') listRuns(): RunRecord[]

/**
 * Start one card run: validate the form, create the run directory and
 * Workspace, create the Session, record the run, and enqueue the first user message.
 * @param request - card id, field values, and inline uploads.
 * @param signal - creation-only cancellation; the Session outlives the call.
 * @returns the run id and the Session id that executes it.
 * @throws {RemoteError} `gateway/bad-request` for an unknown card, an unknown template key, a missing
 * required field, or a `file` field with several uploads; nothing is created in that case.
 */
@Remote('run') async run(request: RunCardRequest, signal: AbortSignal): Promise<RunCardValue>
```

Source: [`packages/meridian/meridian-cards/src/index.ts`](../../packages/meridian/meridian-cards/src/index.ts)

<a id="ctxmeridianruns--meridianrunstore"></a>

### `ctx.meridianRuns` — `MeridianRunStore`

Durable run records keyed by run id, opened over the routed storage backend.

```ts cordis-catalog
/**
 * Read one run record.
 * @param runId - run identity.
 * @returns the record, or `undefined` when unknown.
 */
get(runId: string): RunRecord | undefined

/**
 * Read the run that executes in one Session.
 * @param sessionId - Session identity.
 * @returns the record, or `undefined` when the Session is not a card run.
 */
bySession(sessionId: SessionId): RunRecord | undefined

/**
 * Snapshot every run, newest first.
 * @returns the records ordered by `createdAt` descending.
 */
list(): RunRecord[]

/**
 * Insert or replace one run record durably.
 * @param record - the full record.
 */
async put(record: RunRecord): Promise<void>

/**
 * Change the mutable fields of one run durably.
 * @param runId - run identity.
 * @param patch - fields to overwrite; `undefined` values are ignored.
 * @returns the updated record.
 * @throws when the run is unknown.
 */
async update(runId: string, patch: RunPatch): Promise<RunRecord>

/**
 * Remove one run record durably.
 * @param runId - run identity.
 * @returns whether a record existed.
 */
async delete(runId: string): Promise<boolean>
```

Types: [SessionId](core.md)

Source: [`packages/meridian/meridian-cards/src/run-store.ts`](../../packages/meridian/meridian-cards/src/run-store.ts)

<a id="meridian-events"></a>

### `meridian/*` events

<a id="meridianrun-changed--emit"></a>

#### `meridian/run-changed` — emit

One run record was created or changed.

```ts cordis-catalog
/**
 * One run record was created or changed.
 * @mode emit
 * @param record - the new durable record.
 */
'meridian/run-changed'(record: RunRecord): void
```

Source: [`packages/meridian/meridian-cards/src/run-store.ts`](../../packages/meridian/meridian-cards/src/run-store.ts)
<!-- END GENERATED cordis-surface -->
