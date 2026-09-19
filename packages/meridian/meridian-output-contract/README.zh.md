---
description: "dsh-meridian 卡片运行的输出契约：在回合即将结束时按卡片的 JSON Schema 校验 output/result.json，引导一次纠正重试，并结算运行状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-output-contract

[English](README.md) | 中文

## 概述

当卡片运行的回合即将结束时，本插件读取 `<run.cwd>/output/result.json`，按运行记录上保存的契约快照校验，要么把运行标记为 `succeeded`，要么向同一回合引导一条纠正用户消息，让模型在上下文完整的情况下重写文件。第二次失败标记为 `incomplete-output`；无契约的运行在回合结束时直接成功。回合中止、回合错误和 Agent 错误把运行结算为 `cancelled` 或 `failed`。非卡片运行的 Session 绝不被触碰。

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

在提供 `ctx.meridianRuns` 的 `dsh-meridian-cards` 之后挂载；插件同时注入 `agents`。无需配置。

```yaml
- name: '@deepseek-ai/dsh-meridian-output-contract'
```

### 支持的 schema 子集

`validateResult(contract, value)` 是卡片作者手写的 JSON Schema 子集：`type` 为 `object`（`properties`、`required`；允许额外键）、`array`（`items`）、`string`、`number`、`integer`、`boolean`、`null`，以及标量 `enum`，可任意嵌套。没有可识别 `type` 的节点除 `enum` 外不做断言。每条违规都收集为 `<json-path>: <problem>`，例如 `$.核减率: expected number` 或 `$: missing required property "项目名称"`。

### 状态结算

| 事件 | 条件 | 状态 |
|---|---|---|
| `agent/turn-stopping` | 无契约 | `succeeded` |
| `agent/turn-stopping` | 文件合法 | `succeeded` |
| `agent/turn-stopping` | 文件缺失、不可解析或不合法，且尚未重试 | `attempts` 变为 1，引导纠正消息，状态保持 `running` |
| `agent/turn-stopping` | 重试后仍不合法 | `incomplete-output`，违规列表记入 `error` |
| `turn/end` 原因 `aborted` | 运行仍在进行 | `cancelled` |
| `turn/end` 原因 `error` 或 `max-tokens`、`agent/error` | 运行仍在进行 | `failed`，消息记入 `error` |

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部 — 点击展开</summary>

`agent/turn-stopping` 是串行且被等待的边界，此时模型不再欠任何回应；在这里 steer 会让循环在同一回合内再跑一步，这正是重试能保留模型上下文的原因。`attempts` 在 steer 之前写入，因此两者之间的崩溃不会造成循环。读取、解析、校验三步在一个 try/catch 内，失败把运行结算为 `failed`；`meridianRuns.update` 失败只记日志，绝不抛进循环。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 监听器、纠正消息、状态结算。 |
| [`src/validate.ts`](src/validate.ts) | JSON Schema 子集校验器。 |
| — | 不发布运行时 invariant 伴随包；除运行记录存储校验的内容外，插件不持有状态。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [卡片](../meridian-cards/README.zh.md) — 运行及其契约快照的来源。
- [Agent 生命周期](../../../docs/agent-lifecycle.zh.md) — `agent/turn-stopping` 与 `steer`。

-----

<a id="model-experience"></a>
## 模型体验

### 契约校验失败后的纠正用户消息

#### 模型看到什么

每次运行至多一次：第一回合结束时没有合法的 `output/result.json`，则向同一回合 steer 一条 `source.kind: 'plugin'`、`plugin: 'meridian-output-contract'` 的用户消息。文本为下方原文，填入以分号连接的违规列表。

##### 纠正消息的原文

```markdown
output/result.json 缺失或不符合契约：<violations joined by ；>。请修正后重写该文件。
```

#### Token 影响

有条件且有上限：每次运行至多一条短用户消息，仅在首次校验失败时出现；长度随违规数量增长。

#### KV Cache 影响

仅追加：该消息追加在模型第一次回答之后，回合继续；请求中更早的内容不会被改写。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **只重试一次** — 每次运行只有一步纠正；进一步修复由用户在 Session 中继续。
- **schema 子集** — `oneOf`、`$ref`、format 与数值范围被忽略；依赖它们的契约校验力度比看起来弱。
- **以文件为信号** — 校验读取磁盘上的文件；模型只在对话里打印而未写入的结果视为缺失。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
