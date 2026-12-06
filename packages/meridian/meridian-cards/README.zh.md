---
description: "dsh-meridian 的卡片运行：card.json 发现、表单到 prompt 的组装、每次运行的独立工作区、持久化运行记录，以及供组合政务 Web 界面的宿主使用的 meridianCards Remote。"
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-cards

[English](README.md) | 中文

## 概述

卡片是放在 skill 旁边的一个 `card.json`：标题、表单（`text`、`textarea`、`select`、`dir`、`file`、`files` 字段）、带 `{{key}}` 占位符的 prompt 模板，以及可选的一份 JSON Schema，用来约束运行产出的 `output/result.json`。提交卡片会变成一个普通的根 Session，其工作目录是新建的 `<runsRoot>/<runId>/`，其中 `inputs/` 存放解码后的上传文件，`output/` 为空。插件把每次运行记录进 `meridian_runs` 存储域（`ctx.meridianRuns`），并以 `meridianCards` Remote 向浏览器暴露卡片与运行记录。运行状态随后由输出契约插件结算。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与 `agents`、`agentDefaultModel`、`storageDomain`、`workspaceRegistry` 一同挂载；`agentPresets` 与 `sessionTitle` 存在时会被使用。`dsh-meridian-app` 组合包已为 `meridian` profile 做好这件事。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-meridian-cards'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `includeBuiltinCards` | `true` | 先扫描随 `dsh-meridian-skills` 资源附带的卡片。 |
| `userCardsRoot` | `<DSH_HOME>/meridian/cards` | 用户自建卡片目录：每张卡片一个文件夹，内含 `card.json`。 |
| `cardRoots` | `[]` | 在用户目录之后扫描的额外绝对路径根目录。 |
| `runsRoot` | `<DSH_HOME>/meridian/runs` | 每次运行在此目录下获得一个工作目录。 |

同一 id 以先扫到的根目录为准。`card.json` 不可读或不合法的卡片会记录日志并跳过，绝不致命。

### Remote 方法（`ctx.remote.meridianCards`）

| 方法 | 返回 | 说明 |
|---|---|---|
| `list()` | `CardSummary[]` | 不含模板的全部卡片；`hasContract` 表示是否有契约。 |
| `get(cardId)` | `CardDef` | 未知 id 返回 `gateway/bad-request`。 |
| `run({ cardId, values, files })` | `{ runId, sessionId }` | `files` 按字段键携带 base64 字节；文件名以 `inputs/<name>` 形式替换字段值。校验失败（`未知卡片`、`必填字段缺失`、`模板中出现未知字段`、`只接受一个文件`）返回 `gateway/bad-request` 且不创建任何东西。 |
| `listRuns()` | `RunRecord[]` | 最新在前。 |

### 运行记录（`ctx.meridianRuns`）

`get(runId)`、`bySession(sessionId)`、`list()`、`put(record)`、`update(runId, { status, attempts, endedAt, error })`、`delete(runId)`。每次写入都会发出 `meridian/run-changed`。激活时，仍为 `running` 但其 Session 没有存活 Agent 的记录会变为 `interrupted`。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部 — 点击展开</summary>

`run` 先校验表单（`applyFileValues` 之后 `assemblePrompt`），所以非法提交不会触碰任何东西。随后创建运行目录并写入上传文件，在该目录创建或复用 Workspace，解析默认 Agent preset 与模型，以运行目录作为 `meta.cwd` 创建 Agent，把 Session 挂到 Workspace，按卡片标题重命名 Session，写入运行记录，最后通过 `agent.followup` 入队第一条用户消息。目录建立之后的任何失败都会逆序撤销（记录、Workspace 挂载、Agent、目录），每一步只记录日志而不抛错。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口、`MeridianCardService`（`meridianCards` Remote）、发起与回滚。 |
| [`src/paths.ts`](src/paths.ts) | 卡片搜索根目录与运行目录的位置。 |
| [`src/card-schema.ts`](src/card-schema.ts) | `card.json` 校验与列表行投影。 |
| [`src/registry.ts`](src/registry.ts) | 有序根目录扫描。 |
| [`src/assemble.ts`](src/assemble.ts) | 模板插值、skill 手势行、契约尾巴。 |
| [`src/run.ts`](src/run.ts) | 运行目录布局、上传文件命名、文件字段替换。 |
| [`src/run-store.ts`](src/run-store.ts)、[`src/domain.ts`](src/domain.ts) | `meridian_runs` 域及其服务。 |
| [`src/types.ts`](src/types.ts)、[`src/client.ts`](src/client.ts) | 客户端安全的类型词汇。 |
| — | 不发布运行时 invariant 伴随包；运行记录是唯一的可变状态，存储域在持久化边界校验它。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [内置 skill](../meridian-skills/README.zh.md) — 卡片的 skill 正文与内置 `card.json`。
- [输出契约](../meridian-output-contract/README.zh.md) — 运行状态如何结算。
- [卡片页](../meridian-client-ui-cards/README.zh.md) — 浏览器一侧。
- [API Gateway](../../../docs/api-gateway.zh.md) — Remote 方法如何到达浏览器。

-----

<a id="model-experience"></a>
## 模型体验

### 卡片运行的第一条用户消息

#### 模型看到什么

运行开始时由 `agent.followup` 入队的一条普通用户消息（`source.kind: 'user'`）。首行是 `/<card-id>`，`dsh-tool-skill` 把它识别为用户 skill 手势并注入该卡片的 skill 正文；其余是卡片的 `promptTemplate`，每个 `{{key}}` 换成提交值，文件字段换成 `inputs/<name>` 路径；若卡片声明了 `outputContract`，则在一个空行之后追加下方的契约尾巴，中间是格式化后的 schema。

##### 契约尾巴的原文

```markdown
完成任务后，必须把结构化结果写入 output/result.json，符合以下 JSON Schema：
<JSON.stringify(outputContract, null, 2)>
所有产出文件写入 output/ 目录。
```

#### Token 影响

仅在卡片运行时出现：一条用户消息，大小为模板加提交值加格式化契约。系统提示词不增加任何内容。

#### KV Cache 影响

仅追加：该消息是新 Session 的第一轮，从不改写。它触发的 skill 正文由 `dsh-tool-skill` 在其插入点追加。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **内联上传** — 文件以 base64 随 `run` 请求内联传输，而不走流式上传路由，因为该路由把文件暂存到已存在的 Session，而运行的 Session 由 `run` 自己创建。因此超大文件受请求大小限制。
- **无浏览器推送** — `meridian/run-changed` 只是 Host 事件；转发事件白名单在 `dsh-api-remotes` 中，因此卡片页在 Session 状态变化时重新读取 `listRuns`。
- **卡片即文件** — 本阶段没有卡片编辑器、AI 起草或 zip 导入；在 `userCardsRoot` 下以文件夹方式编写卡片。
- **单一默认 preset** — 每次运行都使用默认 Agent preset 与模型；卡片的模型提示（`recommendedTier`）只展示不强制。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
