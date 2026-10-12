---
description: "Add the dsh-meridian government-affairs skills, card runs with output contracts, and the browser cards page to a Web profile."
kind: "package-bundle"
---

# @deepseek-ai/dsh-meridian-app

English | [中文](README.zh.md)

## Summary

`dsh-meridian-app` is the bundle behind the shipped `meridian` profile (`dsh --profile meridian`). Layered after `@deepseek-ai/dsh-base` and `@deepseek-ai/dsh-web-app`, it adds the seven bundled government-affairs skills, the `meridianCards` Host service that turns a card form into a per-run Session, the output-contract driver that validates `output/result.json` and steers one corrective retry, and the browser Cards page. Removing the layer leaves the stable Web composition unchanged.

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

### Start the shipped profile

```sh
pnpm run build
pnpm run meridian
```

`pnpm run meridian` starts the built CLI (`node apps/cli/lib/bin.js --profile meridian`). Do not start the profile through `pnpm dsh` from a source checkout: the `tsx` loader applies the repository's tsconfig path aliases to the already-built `lib/*.js` files, so `@deepseek-ai/dsh-tools` is loaded twice (once from `src`, once from `lib`) and every tool call fails with `Cannot read properties of undefined (reading 'prepare')`.

The `meridian` template composes `dsh-base`, `dsh-web-app`, and this bundle in that order. The Web sidebar gains a **Cards** entry; every card run opens as an ordinary Session whose working directory is `$DSH_HOME/meridian/runs/<runId>/`.

### Add to another Web profile

```sh
dsh plugin --profile web add @deepseek-ai/dsh-meridian-app
```

### What you get

| Row | Plugin | Contribution |
|---|---|---|
| `meridian-skills` | [`@deepseek-ai/dsh-meridian-skills`](../../meridian/meridian-skills/README.md) | Seven bundled skills in the session catalog |
| `meridian-cards` | [`@deepseek-ai/dsh-meridian-cards`](../../meridian/meridian-cards/README.md) | Card discovery, prompt assembly, per-run workspaces, run records, the `meridianCards` Remote |
| `meridian-output-contract` | [`@deepseek-ai/dsh-meridian-output-contract`](../../meridian/meridian-output-contract/README.md) | `output/result.json` validation and one corrective retry per run |
| `ui-meridian-cards` | [`@deepseek-ai/dsh-meridian-client-ui-cards`](../../meridian/meridian-client-ui-cards/README.md) | The browser Cards page |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package's runtime content is [`cordis.patch.yml`](cordis.patch.yml): one `insert` list adding the four rows above. Every row is additive; the bundle overrides no base or Web row and holds no mutable state.

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | Ordered patch containing the four meridian rows |
| [`src/index.ts`](src/index.ts) | Empty module entry; the patch is the runtime content |
| — | No runtime invariant companion is published; the package carries only a static profile patch. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Web bundle](../web-app/README.md) — the stable browser layer this patch extends.
- [Profiles](../../boot/app-boot/README.md) — how the `meridian` template is initialized.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the Host-side meridian plugins this bundle inserts.

#### KV Cache effect

This bundle adds no model request content of its own; the skills, cards, and output-contract plugins own their prompt and cache effects.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Ordered composition** — `dsh-base`, `dsh-web-app`, and this package must remain in that order; the Cards page needs the Web runtime.
- **Single-user only** — the bundle inherits the Web surface's trust model; no login or per-user run ownership is added.
- **Deferred to a later phase** — card editor, AI card drafting, zip import/export, business metrics dashboard, CNY cost accounting, and tiered approval policy.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
