---
description: "为 Web profile 添加 dsh-meridian 政务 skill、带输出契约的卡片运行以及浏览器卡片页。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-meridian-app

[English](README.md) | 中文

## 概述

`dsh-meridian-app` 是随附 `meridian` profile（`dsh --profile meridian`）背后的组合包。它叠在 `@deepseek-ai/dsh-base` 与 `@deepseek-ai/dsh-web-app` 之后，加入七个内置政务 skill、把卡片表单变成独立运行 Session 的 `meridianCards` Host 服务、校验 `output/result.json` 并引导一次纠正重试的输出契约驱动，以及浏览器卡片页。移除该层后，稳定的 Web composition 保持不变。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 启动随附 profile

```sh
pnpm run build
pnpm run meridian
```

`pnpm run meridian` 启动的是构建好的 CLI（`node apps/cli/lib/bin.js --profile meridian`）。不要在源码检出里用 `pnpm dsh` 启动该 profile：`tsx` 加载器会把仓库 tsconfig 的路径别名应用到已构建的 `lib/*.js` 上，导致 `@deepseek-ai/dsh-tools` 被加载两份（一份来自 `src`，一份来自 `lib`），所有工具调用都会以 `Cannot read properties of undefined (reading 'prepare')` 失败。

`meridian` 模板依次组合 `dsh-base`、`dsh-web-app` 和本包。Web 侧栏会多出一个**卡片**入口；每次卡片运行都是一个普通 Session，其工作目录为 `$DSH_HOME/meridian/runs/<runId>/`。

### 添加到其他 Web profile

```sh
dsh plugin --profile web add @deepseek-ai/dsh-meridian-app
```

### 获得的功能

| 行 | 插件 | 贡献 |
|---|---|---|
| `meridian-skills` | [`@deepseek-ai/dsh-meridian-skills`](../../meridian/meridian-skills/README.zh.md) | 会话目录中的七个内置 skill |
| `meridian-cards` | [`@deepseek-ai/dsh-meridian-cards`](../../meridian/meridian-cards/README.zh.md) | 卡片发现、prompt 组装、每次运行的独立工作区、运行记录、`meridianCards` Remote |
| `meridian-output-contract` | [`@deepseek-ai/dsh-meridian-output-contract`](../../meridian/meridian-output-contract/README.zh.md) | `output/result.json` 校验与每次运行一次纠正重试 |
| `ui-meridian-cards` | [`@deepseek-ai/dsh-meridian-client-ui-cards`](../../meridian/meridian-client-ui-cards/README.zh.md) | 浏览器卡片页 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

本包的运行时内容就是 [`cordis.patch.yml`](cordis.patch.yml)：一个 `insert` 列表加入上述四行。每一行都是新增；本组合包不覆盖任何 base 或 Web 行，也不持有可变状态。

| 文件 | 角色 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | 包含四个 meridian 行的有序 patch |
| [`src/index.ts`](src/index.ts) | 空模块入口；patch 才是运行时内容 |
| — | 不发布运行时 invariant 伴随包；本包只携带静态 profile patch。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Web 组合包](../web-app/README.zh.md) — 本 patch 所扩展的稳定浏览器层。
- [Profile](../../boot/app-boot/README.zh.md) — `meridian` 模板如何初始化。

-----

<a id="model-experience"></a>
## 模型体验

间接地，通过本组合包插入的 Host 侧 meridian 插件。

#### KV Cache 影响

本组合包自身不添加任何模型请求内容；skill、卡片和输出契约插件各自负责其 prompt 与缓存影响。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **有序组合** — `dsh-base`、`dsh-web-app` 与本包必须保持该顺序；卡片页依赖 Web 运行时。
- **仅单用户** — 本组合包沿用 Web 界面的信任模型；未加入登录或按用户的运行归属。
- **延期到后续阶段** — 卡片编辑器、AI 起草卡片、zip 导入导出、业务指标看板、人民币成本核算、分级审批策略。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
