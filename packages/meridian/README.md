---
description: "The Meridian package map for government-affairs skills, card runs, and shared fiscal knowledge, for users and maintainers navigating the group."
kind: "package-group"
---

# packages/meridian

English | [中文](README.zh.md)

## Summary

Meridian provides government-affairs review and drafting skills, task cards, and shared fiscal knowledge. Users submit cards to ordinary chats with checked output files, search original documents and Wiki pages, explore their references, and ask an agent to organize selected documents. The `dsh-meridian-app` bundle composes these packages into the shipped `meridian` profile.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`meridian-skills`](meridian-skills/README.md) | Seven bundled government-affairs skills with their `references/` corpora and built-in `card.json` files | registers on `ctx.skills` |
| [`meridian-cards`](meridian-cards/README.md) | Card discovery, form-to-prompt assembly, per-run workspaces, run records, and the `meridianCards` Remote | `ctx.meridianCards`, `ctx.meridianRuns` |
| [`meridian-output-contract`](meridian-output-contract/README.md) | `output/result.json` validation at turn stop, one corrective retry, run status settlement | no service key |
| [`meridian-client-ui-cards`](meridian-client-ui-cards/README.md) | The browser Cards page and sidebar entry | browser-only |
| [`meridian-knowledge`](meridian-knowledge/README.md) | Shared knowledge indexing, original uploads, text extraction, references, and agent tools | `ctx.meridianKnowledge` |
| [`meridian-client-ui-knowledge`](meridian-client-ui-knowledge/README.md) | The browser Knowledge page, document actions, and reference graph | browser-only |

-----

<a id="related-documentation"></a>
## Related documentation

- [Meridian subsystem](../../docs/subsystems/meridian.md) — cards, runs, run records, and the generated service API.
- [Meridian bundle](../bundle/meridian-app/README.md) — the profile layer that composes these features.
- [Knowledge guide](../../docs/user/guide/knowledge.md) — shared sources, Wiki pages, and references.
- [Skill registry](../skill/skill/README.md) — discovery and precedence the bundled skills join.
- [API Gateway](../../docs/api-gateway.md) — how the card and knowledge Remotes reach the browser.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
