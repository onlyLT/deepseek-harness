---
description: "Meridian 包地图：政务 skill、卡片运行和共享财政知识，供浏览本组的用户与维护者阅读。"
kind: "package-group"
---

# packages/meridian

[English](README.md) | 中文

## 概述

Meridian 提供政务评审与起草 skill（技能）、任务卡片及共享财政知识。用户可通过卡片启动普通会话并检查输出文件，搜索原始资料与 Wiki，浏览引用关系，以及让 agent（智能体）整理选中的资料。`dsh-meridian-app` 组合包将这些包组合为随附的 `meridian` profile。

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
| [`meridian-knowledge`](meridian-knowledge/README.zh.md) | 共享知识索引、原文上传、正文提取、引用及智能体工具 | `ctx.meridianKnowledge` |
| [`meridian-client-ui-knowledge`](meridian-client-ui-knowledge/README.zh.md) | 浏览器知识库页面、资料操作及引用图谱 | 仅浏览器 |

-----

<a id="related-documentation"></a>
## 相关文档

- [Meridian 子系统](../../docs/subsystems/meridian.zh.md) — 卡片、运行、运行记录与生成的服务 API。
- [Meridian 组合包](../bundle/meridian-app/README.zh.md) — 组合这些功能的 profile 层。
- [知识库指南](../../docs/user/guide/knowledge.zh.md) — 共享原文、Wiki 与引用。
- [Skill 注册表](../skill/skill/README.zh.md) — 内置 skill 加入的发现与优先级机制。
- [API Gateway](../../docs/api-gateway.zh.md) — 卡片与知识库 Remote 如何到达浏览器。

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
