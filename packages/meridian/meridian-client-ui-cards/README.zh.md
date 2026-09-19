---
description: "Web 客户端的 dsh-meridian 卡片页：侧栏卡片入口、带上传的卡片表单、通过 meridianCards Remote 提交运行，以及运行记录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-client-ui-cards

[English](README.md) | 中文

## 概述

dsh-meridian 卡片的浏览器一侧。侧栏的**卡片**入口打开一个页面：列出 Host 发现的全部卡片，渲染某张卡片的表单（文本、多行文本、下拉、目录、单文件与多文件字段），把所选文件读成 base64，通过 `ctx.remote.meridianCards.run` 开始运行，然后在对话视图中打开新 Session。列表与表单下方的运行记录显示每次运行的状态、时间、纠正次数与错误，并允许重新打开其 Session。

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

在 Web 组合包与 Host 侧 `dsh-meridian-cards` 插件之后插入该行；`dsh-meridian-app` 组合包已这样做。

```yaml
- id: ui-meridian-cards
  name: '@deepseek-ai/dsh-meridian-client-ui-cards'
```

插件注入 `slots`、`locale`、`remote` 与 `uiWorkspace`。它自行挂载生成的 `meridianCards` Remote 贡献，因此无需改动 `api-remotes`。运行记录在页面首次绑定、提交之后、收到任何转发的 `api-session/status` 事件（去抖）以及 `connection/reset` 时重新读取。

### 文案

所有可见字符串都在 `meridianCards` 语言命名空间中（`zh` 为键的来源，`en` 与之对应）：面板标签、列表与表单状态、字段元素、运行状态、相对时间单位，以及引用 Remote 错误及其代码的失败横幅。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部 — 点击展开</summary>

`mount.ts` 挂载 Remote 贡献，注册带声明 store 的 `main` 键控面板（`meridian-cards`）与 `sidebar.panellist` 条目，并持有执行所有 Remote 调用与导航的 `CardsController`。页面只接收 store 份额与普通回调（`ensure`、`refresh`、`select`、`submit`、`refreshRuns`、`openRun`）。代际计数器丢弃被更新读取取代的应答；卸载后丢弃所有迟到的结算。

| 文件 | 职责 |
|---|---|
| [`src/client/mount.ts`](src/client/mount.ts) | 注册、Remote 挂载生命周期、控制器。 |
| [`src/client/cards-store.ts`](src/client/cards-store.ts) | 视图状态及其声明的 action。 |
| [`src/client/CardsPage.tsx`](src/client/CardsPage.tsx) | 列表、表单与运行记录。 |
| [`src/client/form.ts`](src/client/form.ts) | 必填检查、base64 编码、失败文案。 |
| [`src/client/locales.ts`](src/client/locales.ts) | 词典。 |
| [`src/index.ts`](src/index.ts) | 空的 Host 入口。 |
| — | 不发布运行时 invariant 伴随包；页面只在其声明的 store 中持有视图状态。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [卡片 Host 插件](../meridian-cards/README.zh.md) — 本页调用的 Remote。
- [Slots 参考](../../../docs/subsystems/slots.zh.md) — 注册规范。
- [Web 客户端规则](../../client/AGENTS.md) — props、store 与语言规范。

-----

<a id="model-experience"></a>
## 模型体验

无，本页只是浏览器展示；运行起始的用户消息属于 Host 侧卡片插件。

#### KV Cache 影响

本包不发送模型请求，也不改变请求内容。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **按状态轮询** — 没有转发的 `meridian/run-changed` 事件，记录只在 Session 状态变化与手动刷新时更新；在没有 Session 状态变化时结算的状态会保持陈旧直到下次刷新。
- **内联上传** — 文件以 base64 编码进运行请求；没有进度显示，超大文件不实用。
- **不可编辑** — 本阶段不能在页面上创建或编辑卡片。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
