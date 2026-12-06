---
description: "Bundled dsh-meridian government-affairs skills for deployments reviewing budgets, e-government and drone projects, drafting fund measures and official documents, and producing articles."
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-skills

English | [中文](README.zh.md)

## Summary

Agents can load seven Chinese government-affairs workflows ported from meridian-V2: zero-based budget review, e-government project review, drone service review, special-fund measure drafting, official document (公文) writing, WeChat article production, and single-file web article production. Each skill ships its instruction body plus a `references/` corpus (policy excerpts, red flags, pricing benchmarks, templates) that the body cites by relative path. The `card.json` beside each skill is read by the cards plugin, not by this provider.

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

Mount this provider beside the skill registry and `dsh-tool-skill` to expose `zero-budget-review`, `egov-review`, `drone-review`, `fund-measure`, `gongwen`, `wechat-article`, and `web-article` in the session catalog. Each name is also the `/<name>` gesture a card run places on the first line of its prompt.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-meridian-skills'
```

| Field | Default | Meaning |
|---|---|---|
| `assetRoot` | Packaged `assets/` | Absolute resource directory containing one folder per skill; deployments can relocate it outside an application archive. |

A relative root, a missing skill folder, or a `SKILL.md` without a YAML frontmatter description rejects activation. Disposing the plugin removes its candidates. Project and user skills of the same name take precedence through the registry's layering.

### Skill inventory

| Skill | Purpose | References |
|---|---|---|
| `zero-budget-review` | 零基预算评审：必要性、经济性、成本效益审查与核减建议 | judgment framework, cost-benefit, six domain guides |
| `egov-review` | 电子政务评审：信创、政务云、等保、人月单价、运维费 | policy corpus, budget benchmarks, function-point method, red flags |
| `drone-review` | 无人机服务评审：飞行工作量、机巢、执照空域、数据安全、单价对标 | policy corpus, pricing benchmarks, qualifications, equipment, data security, red flags |
| `fund-measure` | 专项资金管理办法起草 | 总纲 |
| `gongwen` | 公文写作（GB/T 9704 版式） | format, legal-document and material skeletons |
| `wechat-article` | 微信公众号学术解读文章 | snippets, theme |
| `web-article` | 自包含单文件 HTML 网页文章 | — |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The provider registers seven bundled candidates at activation, reading each description from the shipped YAML frontmatter. Loaded bodies exclude that metadata. Each candidate exposes its own directory as the resource base, so relative `references/...` paths in the body resolve through ordinary file reads. The cards plugin calls `defaultAssetRoot()` from `@deepseek-ai/dsh-meridian-skills/assets` to locate the built-in `card.json` files.

| File | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Provider registration and configured resource paths. |
| [`src/assets.ts`](src/assets.ts) | Location of the packaged assets. |
| [`src/bundled.ts`](src/bundled.ts) | Bundled skill catalog and frontmatter parser. |
| [`assets/`](assets/) | Seven skill folders, each with `SKILL.md`, `card.json`, and optional `references/`. |
| — | No runtime invariant companion is published: the provider owns immutable candidates and the skill registry owns lifecycle and precedence. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Skill registry](../../skill/skill/README.md) — discovery and precedence.
- [Skill tool](../../skill/tool-skill/README.md) — model-visible catalogs, bodies, and the `/<name>` gesture.
- [Cards](../meridian-cards/README.md) — the form runs that invoke these skills.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-skill`, which renders the catalog entries and the selected instruction body.

#### KV Cache effect

Mounting the provider adds seven catalog entries; loading a skill adds its body at the existing skill-tool insertion point. The provider does not add separate prompt sections.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Chinese-only content** — the skill bodies and references are written for Chinese county-level fiscal review; no localized variants exist.
- **Static corpus** — policy excerpts and pricing benchmarks are snapshots from meridian-V2 and are not refreshed automatically.
- **No office rendering** — the review and drafting skills read DOCX/PDF inputs through whatever tools the deployment mounts; the provider installs none.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
