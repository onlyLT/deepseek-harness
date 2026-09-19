---
description: "The dsh-meridian Cards page for the Web client: the sidebar Cards entry, card forms with uploads, run submission through the meridianCards Remote, and the run history."
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-client-ui-cards

English | [中文](README.zh.md)

## Summary

The browser half of dsh-meridian cards. A **Cards** entry in the sidebar opens a page that lists every card the Host discovered, renders one card's form (text, textarea, select, directory, single and multiple file fields), reads chosen files as base64, starts the run through `ctx.remote.meridianCards.run`, and then opens the new Session in the conversation view. Under the list and the form, the run history shows each run's status, age, correction count, and error, and lets the person reopen its Session.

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

Insert the row after the Web bundle and the Host `dsh-meridian-cards` plugin; the `dsh-meridian-app` bundle does so.

```yaml
- id: ui-meridian-cards
  name: '@deepseek-ai/dsh-meridian-client-ui-cards'
```

The plugin injects `slots`, `locale`, `remote`, and `uiWorkspace`. It mounts the generated `meridianCards` Remote contribution itself, so no `api-remotes` change is needed. The run history is re-read when the page first binds, after a submit, on any forwarded `api-session/status` event (debounced), and on `connection/reset`.

### Copy

Every visible string lives in the `meridianCards` locale namespace (`zh` is the key source, `en` mirrors it): panel label, list and form states, field chrome, run statuses, relative-time units, and failure banners that quote the Remote error with its code.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`mount.ts` mounts the Remote contribution, registers the `main` keyed panel (`meridian-cards`) with a declared store and the `sidebar.panellist` entry, and owns the `CardsController` that performs every Remote call and navigation. The page receives only the store share and plain callbacks (`ensure`, `refresh`, `select`, `submit`, `refreshRuns`, `openRun`). Generation counters drop answers superseded by a newer read; disposal drops every late settlement.

| File | Responsibility |
|---|---|
| [`src/client/mount.ts`](src/client/mount.ts) | Registrations, Remote mount lifecycle, the controller. |
| [`src/client/cards-store.ts`](src/client/cards-store.ts) | View state and its declared actions. |
| [`src/client/CardsPage.tsx`](src/client/CardsPage.tsx) | The list, the form, and the run history. |
| [`src/client/form.ts`](src/client/form.ts) | Required-field checks, base64 encoding, failure text. |
| [`src/client/locales.ts`](src/client/locales.ts) | Dictionaries. |
| [`src/index.ts`](src/index.ts) | Inert Host entry. |
| — | No runtime invariant companion is published; the page holds only view state in its declared store. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Cards Host plugin](../meridian-cards/README.md) — the Remote this page calls.
- [Slots reference](../../../docs/subsystems/slots.md) — registration discipline.
- [Web client rules](../../client/AGENTS.md) — props, stores, and locale discipline.

-----

<a id="model-experience"></a>
## Model Experience

None, as this page is browser presentation only; the user message a run starts with belongs to the Host cards plugin.

#### KV Cache effect

This package sends no model requests and changes no request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Polling by status** — without a forwarded `meridian/run-changed` event, the history refreshes on Session status changes and manual refresh; a status settled while no Session status changes stays stale until the next refresh.
- **Inline uploads** — files are base64-encoded into the run request; there is no progress display and very large files are impractical.
- **No editing** — cards cannot be created or edited from the page in this phase.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
