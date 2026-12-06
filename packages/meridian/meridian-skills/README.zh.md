---
description: "随包附带的 dsh-meridian 政务 skill，供需要预算评审、电子政务与无人机项目评审、资金办法与公文起草以及文章生产能力的部署使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-skills

[English](README.md) | 中文

## 概述

Agent（智能体）可以加载从 meridian-V2 移植的七个政务工作流：零基预算评审、电子政务项目评审、无人机服务评审、专项资金管理办法起草、公文写作、微信公众号文章生产、单文件网页文章生产。每个 skill 随附指令正文和一个 `references/` 语料（政策摘录、红线、价格基准、模板），正文以相对路径引用它们。每个 skill 旁的 `card.json` 由卡片插件读取，本提供方不读取。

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

将本提供方与 skill 注册表及 `dsh-tool-skill` 一同挂载，即可在会话目录中提供 `zero-budget-review`、`egov-review`、`drone-review`、`fund-measure`、`gongwen`、`wechat-article` 与 `web-article`。每个名字同时也是卡片运行放在 prompt 首行的 `/<name>` 手势。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-meridian-skills'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `assetRoot` | 包内的 `assets/` | 每个 skill 一个文件夹的绝对资源目录；部署可将其放在应用归档之外。 |

相对路径、skill 文件夹缺失或 `SKILL.md` 的 YAML frontmatter 缺少描述都会导致激活失败。卸载插件会移除其候选项。同名的项目和用户 skill 通过注册表的分层优先生效。

### skill 清单

| skill | 用途 | 参考资料 |
|---|---|---|
| `zero-budget-review` | 零基预算评审：必要性、经济性、成本效益审查与核减建议 | 判断框架、成本效益、六个领域指南 |
| `egov-review` | 电子政务评审：信创、政务云、等保、人月单价、运维费 | 政策语料、预算基准、功能点法、红线 |
| `drone-review` | 无人机服务评审：飞行工作量、机巢、执照空域、数据安全、单价对标 | 政策语料、价格基准、资质、设备、数据安全、红线 |
| `fund-measure` | 专项资金管理办法起草 | 总纲 |
| `gongwen` | 公文写作（GB/T 9704 版式） | 版式、法定公文与事务性材料骨架 |
| `wechat-article` | 微信公众号学术解读文章 | 片段、主题 |
| `web-article` | 自包含单文件 HTML 网页文章 | — |

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部 — 点击展开</summary>

提供方在激活时注册七个随附候选项，从随附的 YAML frontmatter 读取描述。加载的正文不包含该元数据。每个候选项以自己的目录作为资源基目录，因此正文中的相对 `references/...` 路径通过普通文件读取即可解析。卡片插件调用 `@deepseek-ai/dsh-meridian-skills/assets` 的 `defaultAssetRoot()` 定位内置 `card.json`。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 提供方注册与配置资源路径。 |
| [`src/assets.ts`](src/assets.ts) | 随包资源的位置。 |
| [`src/bundled.ts`](src/bundled.ts) | 随附技能目录与 frontmatter 解析器。 |
| [`assets/`](assets/) | 七个 skill 文件夹，各含 `SKILL.md`、`card.json` 和可选的 `references/`。 |
| — | 不发布运行时 invariant 伴随包：提供方持有不可变候选项，skill 注册表负责生命周期与优先级。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Skill 注册表](../../skill/skill/README.zh.md) — 发现与优先级。
- [Skill 工具](../../skill/tool-skill/README.zh.md) — 模型可见的目录、正文与 `/<name>` 手势。
- [卡片](../meridian-cards/README.zh.md) — 调用这些 skill 的表单运行。

-----

<a id="model-experience"></a>
## 模型体验

间接地，通过 `dsh-tool-skill` 渲染目录条目与所选指令正文。

#### KV Cache 影响

挂载提供方会增加七个目录条目；加载某个 skill 会在现有 skill 工具插入点加入其正文。提供方不添加单独的 prompt 段落。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **仅中文内容** — skill 正文与参考资料面向中国县级财政评审编写；没有本地化变体。
- **静态语料** — 政策摘录与价格基准是 meridian-V2 的快照，不会自动刷新。
- **不含 Office 渲染** — 评审与起草 skill 通过部署所挂载的工具读取 DOCX/PDF 输入；提供方自身不安装任何工具。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
