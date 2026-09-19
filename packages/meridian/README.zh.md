---
description: "meridian 组地图：政务 skill、带输出契约的卡片运行，以及组成 dsh-meridian 的浏览器卡片页，供浏览本组的用户与维护者阅读。"
kind: "package-group"
---

# packages/meridian

[English](README.md) | 中文

## 概述

meridian 组把 meridian-V2 的政务工作流移植到 dsh 上。七个内置 skill 承载评审与起草方法论；卡片是放在 skill 旁的表单，提交后成为一个在全新独立运行目录中工作的普通 Session；输出契约检查运行的 `output/result.json` 并引导一次纠正重试；浏览器卡片页是人们填写表单与跟踪运行的地方。`packages/bundle` 中的 `dsh-meridian-app` 组合包把本组组合成随附的 `meridian` profile。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`meridian-skills`](meridian-skills/README.zh.md) | 七个内置政务 skill 及其 `references/` 语料与内置 `card.json` | 注册到 `ctx.skills` |
| [`meridian-cards`](meridian-cards/README.zh.md) | 卡片发现、表单到 prompt 的组装、每次运行的独立工作区、运行记录与 `meridianCards` Remote | `ctx.meridianCards`、`ctx.meridianRuns` |
| [`meridian-output-contract`](meridian-output-contract/README.zh.md) | 回合结束时校验 `output/result.json`、一次纠正重试、运行状态结算 | 无服务键 |
| [`meridian-client-ui-cards`](meridian-client-ui-cards/README.zh.md) | 浏览器卡片页与侧栏入口 | 仅浏览器 |

-----

<a id="related-documentation"></a>
## 相关文档

- [Meridian 子系统](../../docs/subsystems/meridian.zh.md) — 卡片、运行、运行记录与生成的服务 API。
- [meridian 组合包](../bundle/meridian-app/README.zh.md) — 插入四行的 profile 层。
- [Skill 注册表](../skill/skill/README.zh.md) — 内置 skill 加入的发现与优先级机制。
- [API Gateway](../../docs/api-gateway.zh.md) — `meridianCards` Remote 如何到达浏览器。

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
