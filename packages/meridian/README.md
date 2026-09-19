---
description: "The meridian group map: government-affairs skills, card runs with output contracts, and the browser Cards page that together form dsh-meridian, for users and maintainers navigating the group."
kind: "package-group"
---

# packages/meridian

English | [中文](README.zh.md)

## Summary

The meridian group ports the meridian-V2 government-affairs workflow onto dsh. Seven bundled skills carry the review and drafting methodology; a card is a form beside a skill whose submission becomes one ordinary Session working in a fresh per-run directory; an output contract checks the run's `output/result.json` and steers one corrective retry; the browser Cards page is where people fill in forms and follow runs. The `dsh-meridian-app` bundle in `packages/bundle` composes the group into the shipped `meridian` profile.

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

-----

<a id="related-documentation"></a>
## Related documentation

- [Meridian subsystem](../../docs/subsystems/meridian.md) — cards, runs, run records, and the generated service API.
- [Meridian bundle](../bundle/meridian-app/README.md) — the profile layer that inserts the four rows.
- [Skill registry](../skill/skill/README.md) — discovery and precedence the bundled skills join.
- [API Gateway](../../docs/api-gateway.md) — how the `meridianCards` Remote reaches the browser.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
