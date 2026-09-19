# dsh-meridian V3 一期设计

- 日期：2026-09-18
- 分支：`meridian-v3`（onlyLT/deepseek-harness fork）

## 目标

以 DeepSeek Harness（dsh）为基础框架，把 meridian-V2 的两项核心能力移植为 dsh 插件：

1. 领域 skill 包：零基预算评审、电子政务评审、无人机服务评审、专项资金管理办法起草、公文写作、公众号文章、网页文章。
2. 卡片系统 + 输出契约自动修复：非技术用户通过表单发起一次 agent 运行；带契约的卡片跑完后校验 `output/result.json`，失败时在同一回合内纠正一次。

产品定位：**通用 agent 加政务扩展**。dsh 原生 Web UI、对话、workspace、设置全部保留，卡片是侧边栏多出的一个入口。

产品名：dsh-meridian（遵循 dsh 品牌规范"用 DSH 缩写"的建议）。

## 一期明确不做

卡片编辑器、AI 起草卡片、zip 导入导出、多用户登录、公务案头主题、业务指标看板、人民币成本核算、三级审批策略、Electron 打包。

## 架构

新增包组 `packages/meridian/` 和一个 bundle。不改动任何 dsh 现有包的行为。

```
packages/meridian/
  skills/            @deepseek-ai/dsh-meridian-skills            host：7 个领域 skill 的 bundled provider
  cards/             @deepseek-ai/dsh-meridian-cards             host：卡片注册表、prompt 组装、运行发起、运行记录、meridianCards Remote
  output-contract/   @deepseek-ai/dsh-meridian-output-contract   host：result.json 校验 + 一次同回合纠正
  client-ui-cards/   @deepseek-ai/dsh-meridian-client-ui-cards   client：侧边栏"卡片"入口与卡片页
packages/bundle/meridian-app/   @deepseek-ai/dsh-meridian-app    bundle：cordis.patch.yml 插入上面四个插件
```

host 与 client 拆成两个包是 dsh 构建的硬约束：一个包只能属于 host 或 client 一个 tsconfig 聚合，Typert 的 `./remote` 产物由 host 构建生成、client 包消费。

dsh 现有文件只改两处：

- `packages/boot/app-boot/src/profile.ts` 的 `PROFILE_TEMPLATES` 增加 `meridian: { bundles: [dsh-base, dsh-web-app, dsh-meridian-app] }`。
- `apps/cli/package.json` 增加对 `@deepseek-ai/dsh-meridian-app` 的运行时依赖。

启动：`pnpm dsh --profile meridian`。

包名沿用 `@deepseek-ai/dsh-` 前缀，因为 monorepo 的构建、约束检查、覆盖率和 README 校验脚本都按该前缀匹配。这些包只在 workspace 内使用，不发布。

## 组件

### skills 包

照 `packages/skill/skill-office` 的 bundled provider 模式实现。

- `assets/<id>/{SKILL.md, card.json, references/}`：从 meridian-V2 `resources/cards/<id>/` 原样复制，不含 `chat` 卡（dsh 本身就是对话）。
- provider 名 `dsh-meridian`，source `bundled`，rank `BUNDLED_SKILL_RANK`，只读 SKILL.md，忽略 card.json。
- Config：`assetRoot?: string`（绝对路径，默认打包内 assets）。
- 导出 `SKILL_NAMES` 和 `defaultAssetRoot()` 供 cards 包定位内置卡片目录。

### cards 包（host）

- **类型** `CardDef`：移植 V2 的 `CardField`（`file|files|text|textarea|select|dir`）、`CardDef`（id/title/description/icon/recommendedTier/kind/fields/promptTemplate/outputContract/metricsMapping），`kind` 只接受 `form`。schemastery 校验。
- **CardRegistry**：扫描 `cardRoots` 下 `*/card.json`。默认根：skills 包 assets 目录 + `<DSH_HOME>/meridian/cards`。非法卡片 warn 后跳过。同 id 以先扫到的根为准。
- **assemblePrompt(card, values)**：移植 V2 逻辑。`{{key}}` 插值；模板出现未定义字段抛错；必填缺失抛错；数组值以换行连接。组装结果以 `/<card.id>\n` 开头，利用 tool-skill 的 `/<name>` 前置注入让 SKILL.md 确定进入上下文。有契约时追加：

  ```
  完成任务后，必须把结构化结果写入 output/result.json，符合以下 JSON Schema：
  <JSON.stringify(outputContract, null, 2)>
  所有产出文件写入 output/ 目录。
  ```

- **运行侧车**：storageDomain 域 `meridian_runs` v1，表 `runs`。storageDomain 同名域只允许打开一次，因此 cards 包以 `ctx.meridianRuns` 服务独占该域并暴露 `get / bySession / list / put / update`，output-contract 包注入该服务而不是自己开域。记录：

  ```
  { runId, cardId, cardTitle, sessionId, cwd, status, contract?, attempts, createdAt, endedAt?, error? }
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted' | 'incomplete-output'
  ```

  域定义和 `RunStatus` 类型从 cards 包导出，output-contract 包引用。

- **MeridianCardService**（Typert `@Remote`）：
  - `list(): CardSummary[]`
  - `get(id): CardDef`
  - `run({ cardId, values, files }): { runId, sessionId }`，`files` 为 `{ fieldKey, name, data }[]`，`data` 是 base64。dsh 的浏览器上传接口把文件暂存到某个已存在的 Session 作用域，而卡片运行的 Session 要到提交时才创建，所以一期直接随请求内联文件。
  - `listRuns(): RunRecord[]`
  - host 侧发 Cordis 事件 `meridian/run-changed`。浏览器转发事件白名单在 `api-remotes` 核心包内且不可扩展，一期不改核心包：卡片页在打开、提交后以及收到 `api-session/status` 转发事件时重新拉取 `listRuns`。
- **run 流程**：
  1. 取卡、校验字段。
  2. 生成 runId，建 `<DSH_HOME>/meridian/runs/<runId>/{inputs,output}`。
  3. 把随请求内联的 base64 文件解码写入 `inputs/`（文件名净化为叶名，同名加 `(n)` 去重），字段值替换为 `inputs/<name>`。
  4. 组装 prompt。
  5. `ctx.workspaceRegistry.create(runDir)`，`ctx.agents.create({ sessionId, meta: { cwd: runDir } })`，`workspace.attachSession(sessionId)`。
  6. 写侧车记录（status running）。
  7. `agent.followup(createUserMessage({ content: [{type:'text', text}], source: { kind: 'user' } }))`。
  8. 返回 `{ runId, sessionId }`。

  任一步失败：清理已建目录，抛带中文消息的错误。
- **启动修复**：插件 apply 时把侧车里 status 为 running 且无存活 agent 的记录改为 `interrupted`。

### client-ui-cards 包（client）

- `sidebar.panellist` 注册一行"卡片"，`main` 键控面板 `meridian-cards`。
- 面板内容：卡片列表（图标、标题、描述、推荐模型）、表单（六种字段；`file/files` 在浏览器读成 base64 随请求内联，`dir` 为文本输入）、运行记录（状态、卡片名、时间、打开会话按钮）。
- 提交后调 `remote.meridianCards.run`，成功则 `ctx.uiWorkspace.openSession` 跳到对话页。
- 打开页面、提交后、收到 `api-session/status` 转发事件时刷新运行记录。
- 中英双语文案通过 `ctx.locale.register`。

### output-contract 包（host）

- `inject = ['agents', 'meridianRuns']`，通过 cards 包的运行记录服务读写侧车。
- **validateResult(contract, value)**：移植 V2 手写 JSON Schema 子集校验器（object properties/required、string、number、boolean、array items），错误格式 `$.核减率: expected number`。
- 监听 `agent/turn-stopping`：按 `agent.id`（即 sessionId）查侧车。记录存在且 status 为 running 时：
  - 无契约：status → `succeeded`。
  - 有契约：读 `<cwd>/output/result.json`。缺失或非法 JSON 或校验失败：
    - attempts = 0：attempts → 1，`agent.steer(纠正消息)`，纠正消息为 `output/result.json 缺失或不符合契约：<errors 以；连接>。请修正后重写该文件。`，source `{ kind: 'meridian-contract' }`。
    - attempts ≥ 1：status → `incomplete-output`。
    - 通过：status → `succeeded`。
- 监听 `session/event` 的 `turn/end`：reason 为 `aborted` → `cancelled`；reason 为 `error`/`max-tokens` → `failed`，记 error。
- 监听 `agent/error` → `failed`。
- 每次状态变更写 `endedAt`；运行记录服务负责发出 `meridian/run-changed`。

### bundle 与 profile

`packages/bundle/meridian-app/cordis.patch.yml`：

```yaml
- insert:
    - id: meridian-skills
      name: '@deepseek-ai/dsh-meridian-skills'
    - id: meridian-cards
      name: '@deepseek-ai/dsh-meridian-cards'
    - id: meridian-output-contract
      name: '@deepseek-ai/dsh-meridian-output-contract'
    - id: ui-meridian-cards
      name: '@deepseek-ai/dsh-meridian-client-ui-cards'
```

`packages/bundle/meridian-app/package.json` 声明 `dsh.bundle.patch`，依赖四个插件包。

## 数据流（一次卡片运行）

1. 用户在卡片页选卡、填表、选择文件，前端把文件读成 base64。
2. 前端调 `run`。host 建运行目录、落文件、组装 prompt、建 workspace 和 agent、写侧车、发第一条用户消息。
3. 前端打开该会话，用户在 dsh 原生对话页看进度。
4. 回合即将结束时 output-contract 校验，必要时纠正一次，更新侧车状态；卡片页在会话状态变化时重新拉取运行记录。
5. 用户随时可在该会话里继续对话；续跑由 dsh 原生 session 恢复承担。

## 错误处理

| 情形 | 处理 |
|---|---|
| 模板未知字段 / 必填缺失 | `run` 抛中文错误，不建目录不建会话，表单顶部显示 |
| card.json 非法 | warn，卡片不出现在列表 |
| 附件不可读 / 目录创建失败 / agent 创建失败 | `run` 失败并清理 runDir |
| 回合报错或取消 | 侧车记 failed / cancelled，不再纠正 |
| 服务重启时有 running 记录 | 启动时改为 interrupted |
| result.json 两次都不合格 | incomplete-output，会话保留供用户继续 |

## 测试

- skills：列出 7 个 skill、frontmatter 正确、content 与文件一致、dispose 后清空。
- cards host：registry 扫描与跳过非法卡、assemblePrompt 全分支、run 流程用 `agent-loop-testkit` 走通、侧车读写、启动修复。
- output-contract：仿 `goal-round-driver` spec，脚本化 LLM 适配器覆盖：无契约直接成功、一次通过、失败后纠正通过、两次失败进 incomplete-output、turn/end aborted、agent/error。校验器移植 V2 测试。
- `packages/*/*/src` 满足 100% 覆盖门禁；`src/client/*` 按仓库规则免除。
- 通过 `pnpm run constraints`、`typecheck`、`lint`、`build`。

## 实施顺序

1. skills 包 + assets 搬迁。
2. cards 包 host（类型、registry、assembler、侧车、service）。
3. output-contract 包。
4. client-ui-cards 包。
5. bundle + profile 登记 + 根 tsconfig 引用。
6. 全量门禁，`pnpm dsh --profile meridian` 手工冒烟。
