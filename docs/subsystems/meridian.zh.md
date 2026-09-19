# Meridian 卡片

[English](meridian.md) | 中文

meridian 子系统把 skill 旁的一张表单变成一个普通 Session，并按输出契约结算该 Session 的结果。它是建立在现有接缝之上的产品扩展——skill 注册表、Agent 工厂、Workspace、存储域与 Typert Remote 网关——并新增两个 Host 服务和一个事件作用域。[meridian 组 README](../../packages/meridian/README.zh.md) 给出包地图；本页记录共享词汇与服务 API。

## 卡片与运行

卡片是与 skill 的 `SKILL.md` 同目录的一个 `card.json`：id（文件夹名，同时也是 skill 名）、标题、表单字段（`text`、`textarea`、`select`、`dir`、`file`、`files`）、带 `{{key}}` 占位符的 prompt 模板，以及可选的 `outputContract` JSON Schema。`CardDef` 是完整定义；`CardSummary` 是不含模板的列表行。两者都是客户端安全的 JSON，声明于 [`packages/meridian/meridian-cards/src/types.ts`](../../packages/meridian/meridian-cards/src/types.ts)。

运行是卡片的一次提交。`RunCardRequest` 携带卡片 id、已填字段值与内联的 base64 上传文件；`RunCardValue` 返回运行 id 与执行它的 Session id。Session 的工作目录是 `<runsRoot>/<runId>/`，上传文件位于 `inputs/`，模型交付物位于 `output/`；其第一条用户消息以 `/<card-id>` skill 手势开头，接着是插值后的模板，若卡片有契约则以契约尾巴结束。

## 运行记录

`RunRecord` 是 `meridian_runs` 存储域中一次运行的持久化侧车行，以运行 id 为键：卡片 id 与标题、Session id、工作目录、`status`、契约快照、纠正 `attempts` 次数与时间戳。`RunStatus` 为 `running`、`succeeded`、`failed`、`cancelled`、`interrupted` 或 `incomplete-output`。`RunPatch` 列出结算可改动的字段：`status`、`attempts`、`endedAt` 与 `error`。存储在每次持久写入后发出 `meridian/run-changed`；激活时 Session 没有存活 Agent 的 `running` 记录会变为 `interrupted`。

## 输出契约

在 `agent/turn-stopping` 时，契约插件读取 `output/result.json`，用 [`packages/meridian/meridian-output-contract/src/validate.ts`](../../packages/meridian/meridian-output-contract/src/validate.ts) 中手写的 JSON Schema 子集按记录上的契约校验，然后要么把运行标记为 `succeeded`，要么向同一回合 steer 一条纠正用户消息（`source.kind: 'plugin'`、`plugin: 'meridian-output-contract'`）。第二次失败结算为 `incomplete-output`；回合中止结算为 `cancelled`；回合与 Agent 错误结算为 `failed`。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Types: [SessionId](core.zh.md)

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
