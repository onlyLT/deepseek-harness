---
description: "为 Web profile 添加政务 skill、卡片运行和共享财政知识库。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-meridian-app

[English](README.md) | 中文

## 概述

`meridian` profile 为 Web UI 添加政务 skill（技能）、任务卡片和共享财政知识库。卡片启动普通会话并检查输出文件。知识库页面可搜索原始资料与 Wiki、展示引用关系，并按需启动 agent（智能体）整理 Wiki。本组合包在 profile 的组合包顺序中位于 `@deepseek-ai/dsh-base` 和 `@deepseek-ai/dsh-web-app` 之后。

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

`meridian` 模板依次组合 `dsh-base`、`dsh-web-app` 和本包。Web 侧栏会多出**卡片**和**知识库**入口；每次卡片运行都是一个普通 Session，其工作目录为 `$DSH_HOME/meridian/runs/<runId>/`。[知识库指南](../../../docs/user/guide/knowledge.zh.md)介绍共享资料与 Wiki 整理。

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
| `meridian-knowledge` | [`@deepseek-ai/dsh-meridian-knowledge`](../../meridian/meridian-knowledge/README.zh.md) | 共享原文与 Wiki 存储、搜索、分类、引用及智能体 Wiki 任务 |
| `meridian-knowledge-tools` | [`@deepseek-ai/dsh-meridian-knowledge/tools`](../../meridian/meridian-knowledge/README.zh.md) | 智能体的知识检索与 Wiki 写入工具 |
| `meridian-knowledge-download` | [`@deepseek-ai/dsh-meridian-knowledge/download`](../../meridian/meridian-knowledge/README.zh.md) | 已索引资料的认证下载 |
| `ui-meridian-knowledge` | [`@deepseek-ai/dsh-meridian-client-ui-knowledge`](../../meridian/meridian-client-ui-knowledge/README.zh.md) | 浏览器知识库页面与图谱 |

### 部署到内网服务器

[`apps/cli/config/examples/meridian-intranet/`](../../../apps/cli/config/examples/meridian-intranet/) 收齐了部署到一台不能访问外网、只能经堡垒机进入的 Linux 服务器所需的全部文件：打包机用的打包脚本、服务器用的安装脚本、home 级补丁、面向自建模型的设置文件，以及 systemd 单元。流程有三个固定点。

**在同平台上构建。** 依赖树里带有预编译的原生包（node-pty、koffi、sharp、ripgrep），而 pnpm 只安装当前平台的那一份，因此离线包必须在与服务器 CPU 架构相同的 Linux 机器上生成。在那台机器上：

```sh
git clone -b meridian-v3 <your fork> dsh && cd dsh
corepack enable && corepack prepare pnpm@11.7.0 --activate
bash apps/cli/config/examples/meridian-intranet/pack-offline.sh
```

`pack-offline.sh` 依次安装、构建、导出组合后的配置做冒烟检查、下载对应的 Node.js 压缩包（`NODE_TARBALL=` 可复用本地副本），最后在 `dist/intranet/` 写出应用归档、运行时、四个部署文件和 `SHA256SUMS`。把整个目录经堡垒机上传；传输有单文件大小上限时用 `split -b 200m` 分卷。

**用脚本安装。** 在服务器上以 root 身份进入上传目录执行：

```sh
sudo bash install.sh --trusted-host 10.20.30.40:3080 \
  --presets ./agent-presets --cards ./cards
```

`--trusted-host` 是用户在浏览器里输入的地址；服务会绑定全部网卡，但 `/api` 的信任栅栏仍会拒绝没有告知过的 Host。`--presets` 与 `--cards` 只在首次安装时把你工作站上对应文件夹的副本填入 `$DSH_HOME/.agent-presets` 和 `$DSH_HOME/meridian/cards`。脚本把 Node.js 解压到 `/opt/node`、应用解压到 `/opt/dsh`，创建 `dsh` 服务账户并设 `DSH_HOME=/var/lib/dsh/home`，在补丁与设置文件缺失时复制过去，写一个占位 `.env`，安装 `dsh-meridian.service`，组合一次 profile 做冒烟检查，然后启动服务。再次运行只升级 `/opt/dsh`，home 目录保持不动。

**指向模型服务器。** 编辑 `$DSH_HOME/settings.yaml`：`llm-pi-ai.providers.intranet` 路由的 `baseURL`（vLLM、SGLang 或网关的 OpenAI 兼容根地址）、其模型 id 与 `contextWindow`，以及 `agent-default-model` 下相同的 id。OpenAI 兼容客户端总会发送 bearer token，所以即便服务器不校验密钥，`$DSH_HOME/.env` 里也必须给 `INTRANET_LLM_API_KEY` 一个值。设置在下一次请求时重新加载。然后从日志里取登录地址，把 `127.0.0.1` 换成服务器地址发给用户：

```sh
journalctl -u dsh-meridian -n 50 | grep 'dsh web:'
```

地址里的 token 每次重启都会变，但用它打开过一次的浏览器会持有一个 30 天的 cookie，签名密钥持久化在 `$DSH_HOME/.credentials.yaml`，所以重启不会让用户掉线。随附补丁还禁用了 DeepSeek 网页搜索路由，否则每次搜索调用都会超时；当服务器能经 `.env` 或单元文件里指定的代理访问 `api.deepseek.com` 时，删掉那一行即可。服务只说无路径前缀的明文 HTTP：前面若挂 TLS 反向代理，必须原样转发 `Host` 与 `Origin`、放行 WebSocket 升级，并把对外名称列入 `--trusted-host`。信任模型就是已知限制里说的单一共享 token，不区分用户。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

本包的运行时内容就是 [`cordis.patch.yml`](cordis.patch.yml)：一个 `insert` 列表加入上述各行。每一行都是新增；本组合包不覆盖任何 base 或 Web 行，也不持有可变状态。

| 文件 | 角色 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | 包含 Meridian 各行的有序 patch |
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

本组合包自身不添加任何模型请求内容；skill、卡片、输出契约和知识库插件各自负责其 prompt 与缓存影响。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **有序组合** — `dsh-base`、`dsh-web-app` 与本包必须保持该顺序；卡片页依赖 Web 运行时。
- **共享授权** — 已认证的浏览器共享服务器上的资料与运行；本组合包不添加个人账户、知识库权限或按用户的所有权。
- **延期到后续阶段** — 卡片编辑器、AI 起草卡片、zip 导入导出、业务指标看板、人民币成本核算、分级审批策略。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
