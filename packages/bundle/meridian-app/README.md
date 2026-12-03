---
description: "Add government-affairs skills, card runs, and a shared fiscal knowledge library to a Web profile."
kind: "package-bundle"
---

# @deepseek-ai/dsh-meridian-app

English | [中文](README.zh.md)

## Summary

The `meridian` profile adds government-affairs skills, task cards, and a shared fiscal knowledge library to the Web UI. Cards start ordinary chats with checked output files. The Knowledge page searches original documents and Wiki pages, displays their references, and starts agent-assisted Wiki work on request. This bundle follows `@deepseek-ai/dsh-base` and `@deepseek-ai/dsh-web-app` in the profile's bundle order.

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

The `meridian` template composes `dsh-base`, `dsh-web-app`, and this bundle in that order. The Web sidebar gains **Cards** and **Knowledge** entries; every card run opens as an ordinary Session whose working directory is `$DSH_HOME/meridian/runs/<runId>/`. The [knowledge guide](../../../docs/user/guide/knowledge.md) covers shared documents and Wiki work.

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
| `meridian-knowledge` | [`@deepseek-ai/dsh-meridian-knowledge`](../../meridian/meridian-knowledge/README.md) | Shared source and Wiki storage, search, classification, references, and agent Wiki runs |
| `meridian-knowledge-tools` | [`@deepseek-ai/dsh-meridian-knowledge/tools`](../../meridian/meridian-knowledge/README.md) | Agent tools for knowledge retrieval and Wiki writing |
| `meridian-knowledge-download` | [`@deepseek-ai/dsh-meridian-knowledge/download`](../../meridian/meridian-knowledge/README.md) | Authenticated downloads of indexed documents |
| `ui-meridian-knowledge` | [`@deepseek-ai/dsh-meridian-client-ui-knowledge`](../../meridian/meridian-client-ui-knowledge/README.md) | The browser Knowledge page and graph |

### Deploy on an intranet server

[`apps/cli/config/examples/meridian-intranet/`](../../../apps/cli/config/examples/meridian-intranet/) holds everything for a Linux server that has no internet access and is reached through a bastion host: a packing script for the build machine, an install script for the server, the home-level patch, a settings file for a self-hosted model, and a systemd unit. The flow has three fixed points.

**Build on the same platform.** The dependency tree carries prebuilt native packages (node-pty, koffi, sharp, ripgrep) and pnpm installs only the current platform's copies, so the package must be produced on a Linux machine of the same CPU architecture as the server. On that machine:

```sh
git clone -b meridian-v3 <your fork> dsh && cd dsh
corepack enable && corepack prepare pnpm@11.7.0 --activate
bash apps/cli/config/examples/meridian-intranet/pack-offline.sh
```

`pack-offline.sh` installs, builds, dumps the composed configuration as a smoke test, downloads the matching Node.js tarball (`NODE_TARBALL=` reuses a local copy), and writes `dist/intranet/` with the application archive, the runtime, the four deployment files, and `SHA256SUMS`. Upload that directory through the bastion host; split the archive with `split -b 200m` when the transfer caps file size.

**Install with the script.** On the server, as root, from the uploaded directory:

```sh
sudo bash install.sh --trusted-host 10.20.30.40:3080 \
  --presets ./agent-presets --cards ./cards
```

`--trusted-host` is the address users type into the browser; the server binds every interface but the `/api` trust fence still rejects any Host it was not told about. `--presets` and `--cards` seed `$DSH_HOME/.agent-presets` and `$DSH_HOME/meridian/cards` from copies of your workstation's folders on first install only. The script unpacks Node.js to `/opt/node` and the application to `/opt/dsh`, creates the `dsh` service account with `DSH_HOME=/var/lib/dsh/home`, copies the patch and settings there when absent, writes a placeholder `.env`, installs `dsh-meridian.service`, composes the profile once as a smoke test, and starts the service. A second run upgrades `/opt/dsh` and leaves the home untouched.

**Point it at the model server.** Edit `$DSH_HOME/settings.yaml`: the `llm-pi-ai.providers.intranet` route's `baseURL` (the OpenAI-compatible root of vLLM, SGLang, or the gateway), its model id and `contextWindow`, and the same id under `agent-default-model`. The OpenAI-compatible client always sends a bearer token, so `$DSH_HOME/.env` must hold a value for `INTRANET_LLM_API_KEY` even when the server checks none. Settings reload on the next request. Then read the login URL from the journal and hand it out with the server address in place of `127.0.0.1`:

```sh
journalctl -u dsh-meridian -n 50 | grep 'dsh web:'
```

The token in that URL changes on every restart, but a browser that used it once holds a 30-day cookie signed by a key persisted in `$DSH_HOME/.credentials.yaml`, so restarts do not log users out. The shipped patch also disables the DeepSeek web-search route, which would otherwise time out on every search call; delete that row when the server reaches `api.deepseek.com` through a proxy named in `.env` or the unit file. The server speaks plain HTTP without a path prefix: a TLS reverse proxy in front must forward `Host` and `Origin` unchanged, pass WebSocket upgrades, and have its public name listed in `--trusted-host`. The trust model is the single shared token described under known limitations; it does not distinguish users.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package's runtime content is [`cordis.patch.yml`](cordis.patch.yml): one `insert` list adding the rows above. Every row is additive; the bundle overrides no base or Web row and holds no mutable state.

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | Ordered patch containing the Meridian rows |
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

This bundle adds no model request content of its own; the skills, cards, output-contract, and knowledge plugins own their prompt and cache effects.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Ordered composition** — `dsh-base`, `dsh-web-app`, and this package must remain in that order; the Cards page needs the Web runtime.
- **Shared authorization** — authenticated browsers share the server's documents and runs; the bundle adds no individual user accounts, collection permissions, or per-user ownership.
- **Deferred to a later phase** — card editor, AI card drafting, zip import/export, business metrics dashboard, CNY cost accounting, and tiered approval policy.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
