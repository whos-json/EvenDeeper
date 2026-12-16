# EvenDeeper 技术参考

[English](TECHNICAL.md) | 中文

本页说明 EvenDeeper 是怎么构建的，以及它给 DeepSeek Harness（DSH）加的每个机制是怎么工作的：用到的钩子、算法、默认值和配置键、失败模式、测试和证据。每条陈述都写明它读自哪个源文件和符号。[README](../README.zh.md) 是项目概览，[研究报告](RESEARCH-REPORT.zh.md)里有案例研究和全部结果（下文的“报告 5.8”指它的第 5.8 节）；[CHANGES-FROM-DSH.zh.md](CHANGES-FROM-DSH.zh.md) 是改动清单，逐项写了默认值和验证方式；[architecture.zh.md](architecture.zh.md) 是本页所依据的上游架构图。

状态用词：**开启**表示在新 profile 的发布 bundle 里默认启用；**开关**表示已经做好，但除非 profile 或研究 overlay 打开，否则是关的；**进行中**表示撰写时工作树里尚未提交的工作。

<a id="contents"></a>
## 目录

- [1. 架构](#architecture)
- [2. agent loop](#agent-loop)
- [3. 机制](#mechanisms)
- [4. 基准测试框架](#benchmark-harness)
- [5. 移植与合并](#porting)
- [6. 从别处借来的功能](#inspired)
- [7. 从零做的功能](#from-scratch)

<a id="architecture"></a>
## 1. 架构

<a id="bundles-and-rows"></a>
### bundle、patch 文件和行

DSH 里的一切都是 [Cordis](cordis-primer.zh.md) 插件，agent loop 也是。**bundle** 是一个包，它的 `package.json` 里有 `dsh.bundle.patch` 字段，指向一个 patch 文件或一个有序列表。`packages/bundle/base/package.json` 指向 `./cordis.patch.yml`；`packages/bundle/web-app/package.json` 依次指向 `cordis.patch.yml`、`cua.patch.yml`，然后是 `presets/{standard,claude,chat,ptc,minimal,cordis}.patch.yml`。

**patch 文件**是一个顶层 YAML 数组，由 [app-boot](../packages/boot/app-boot/src/index.ts) 里的 `parsePatchList` 解析。它有两种条目：

- `- insert: [rows]` 把行追加到根，或者当条目同时带 `id` 时，追加到某个组的 `config` 数组。
- `- id: X` 加上其他键，用来覆盖那个 id 的行。

一**行**（`vendor/loader/src/config/entry.ts` 里的 `EntryOptions`，[patch.ts](../vendor/include/src/patch.ts) 里的 `PatchOptions`）有 `id`、`name`（模块说明符）、`config`、`group`、`disabled`、`inject`、`intercept` 和 `isolate`。覆盖语义来自 `applyPatches`（导出名 `applyEntryPatches`）：

- 每个覆盖键替换整个值。`config` 会被整体替换，从不深度合并，所以每个研究 overlay 都会把它碰到的那一行的所有键重写一遍。
- 覆盖里的 `name` 起断言作用；不匹配时跳过这个 patch 并给出警告。
- 目标 id 不存在只会警告。

没有 `when` 字段。条件挂载靠 `disabled` 里的 `!!js` 表达式，每次决定挂载时求值；`config` 表达式在插件的注入就绪之后，针对插件上下文求值。组行是 `name: cordis:group` 加 `group: true`，子行放在 `config` 里；`isolate` 让这个组对某个服务拥有自己的作用域。[base](../packages/bundle/base/cordis.patch.yml) 里的 Windows Git Bash 组两者都用到了：

```yaml
- id: git-bash
  name: cordis:group
  group: true
  disabled: !!js process.platform !== 'win32'
  isolate:
    shell: true
  config:
    - id: git-bash-sandbox
      name: '@deepseek-ai/dsh-bash-sandbox'
      config:
        timeoutMs: 60000
    - id: git-bash-tool
      name: '@deepseek-ai/dsh-tool-bash'
```

<a id="presets-profiles-overlays"></a>
### preset、profile 和 overlay

profile 的 `package.json` 列出 `dsh.profile.bundles`。[profile.ts](../packages/boot/app-boot/src/profile.ts) 里的 `loadProfileDirectory` 解析每个 bundle 并加载它的 patch；`composeEntries` 把所有层压平成一次 `applyEntryPatches([], layers.flat())` 调用，再由 `mountRootInclude` 挂载结果。按行算，后面的层胜出。顺序来自 [profile-boot.ts](../apps/cli/src/profile-boot.ts) 里 `composeProfile` 的注释：

1. bundle 的 patch，按 `dsh.profile.bundles` 顺序。
2. profile 自己的 `$DSH_HOME/profiles/<name>/cordis.patch.yml`。
3. 主目录级的 `$DSH_HOME/cordis.patch.yml`（`$DSH_HOME` 默认是 `~/.dsh`）。
4. `--patch` 文件，按参数顺序。研究 overlay 从这里进来。
5. 遥测开关。

**preset** 文件插入一行 `@deepseek-ai/dsh-agent-preset`，它的 `config` 里有 `id`、`order` 和 `plugins: [rows]`。[agent-preset](../packages/preset/agent-preset/src/index.ts) 里的 `AgentPreset` 把这份 config 注册到 `agentPresets` 注册表，而不是把插件挂进根树，所以每个 agent 拿到的是它所属 preset 的插件集合。web-app 和 sdk-preset 的根 patch 会禁用一些 base 行（比如 `tool-todo` 和 `git-bash`），再在 Standard、Claude、PTC 和 Cordis preset 里加回来。

**overlay** 就是任何用 `--patch` 传入的 patch。[evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) 按 id 覆盖 `system-prompt`、`tool-todo` 和 `working-directory-context`，并插入 `time-context`。本页里每个开关都有自己的 overlay，这样一个基准条件可以只打开一个想法；见[条件](#conditions)。

<a id="config-schemas"></a>
### 配置 schema

插件用 schemastery 声明配置，从 `@deepseek-ai/schemastery` 导入为 `z`，写成模块导出（`export const Config: z<Config> = z.object({...})`）或者类的静态字段。加载器按它校验一行的 `config` 并填入默认值。[tool-todo](../packages/todo/tool-todo/src/index.ts) 是个典型例子：`allowParallelInProgress: z.boolean().required()`、`continueUntilDone: z.boolean()`、一个 `reminder` 对象（`enabled` false、`intervalSteps` 64、`maxReminderChars` 16384、`emptyListIntervalSteps` 0、`emptyListMaxPerTurn` 2、`promptNudge` false），以及一个 `stopGate` 对象（`enabled` false、`parse` true、`checks` true、`review` false、`maxRetries` 1、`parseTimeoutMs` 5000）。[config-catalog.zh.md](config-catalog.zh.md) 是自动生成的完整键列表。

<a id="faces"></a>
### 宿主端和客户端

一个包可以有两面。`exports` 里的 `"."` 是宿主端（Node）。`"./client"` 是浏览器端，从 `src/client/` 构建；有浏览器端的包还会声明 `"dsh": { "client": { "inject": [...] } }`。[client/modules](../packages/client/modules/src/index.ts) 里的 `clientModules` 服务扫描加载器条目，找出声明了 `dsh.client` 的包，组装浏览器入口图并提供这些 bundle。agent 侧的机制（guard、监听器、工具）在宿主端；任务卡片、站点标签和设置页在客户端。

<a id="composition"></a>
### headless、web 和桌面端的组合

[official-bundles](../packages/util/official-bundles/src/bundles.ts) 里的 `PROFILE_TEMPLATES` 定义了每个 profile 组合哪些 bundle：`web` 是 base + web-app，`headless` 是 base + headless，`sdk` 是 base + sdk-app，`sdk-preset` 再叠上 sdk-preset。`dsh` CLI（[profile-boot.ts](../apps/cli/src/profile-boot.ts)，`runProfile`）启动一个 profile；`dsh <name>` 是 `--profile <name>` 的简写。桌面应用组合 `DESKTOP_BUNDLES = [...web bundles, '@deepseek-ai/dsh-desktop-host']`（[project-manager.ts](../apps/desktop/src/project-manager.ts)），[desktop-host](../apps/desktop-host/src/index.ts) 在一个回环端口上以 profile `desktop` 调用 `runProfile`。

headless（[headless cordis.patch.yml](../packages/bundle/headless/cordis.patch.yml)）覆盖 `system-prompt` 和 `agent-preset-registry`，插入 `headless-startup` 和 `headless-runner`；它没有 HTTP 宿主或浏览器相关的行。它跑的是扁平的 base 树，所以除非 overlay 加上，headless 拿到的就是 base 默认值（没有人设，没有继续执行）。

```mermaid
flowchart TD
  CLI["dsh CLI: runProfile"] --> PROF["profile: dsh.profile.bundles"]
  DESK["desktop-host: runProfile desktop"] --> PROF
  PROF --> BASE["dsh-base: cordis.patch.yml"]
  BASE --> WEB["dsh-web-app: cordis, cua, presets"]
  BASE --> HL["dsh-headless"]
  BASE --> SDK["dsh-sdk-app"]
  SDK --> SDKP["dsh-sdk-preset: presets"]
  WEB --> DH["dsh-desktop-host bundle"]
  PROF --> PP["profile cordis.patch.yml"]
  PP --> HP["home cordis.patch.yml"]
  HP --> OV["--patch overlays"]
  OV --> MOUNT["applyEntryPatches, mountRootInclude"]
```

<a id="agent-loop"></a>
## 2. agent loop

<a id="loop-steps"></a>
### 一轮，逐步拆解

loop 在 [agent.ts](../packages/core/agent-loop/src/agent.ts) 里（`turn()`、`preStep()`、`step()`、`prepareRequest()`、`buildRequest()`）。事件的分发方式由 [runtime-types.ts](../packages/core/agent/src/runtime-types.ts) 和 [events.ts](../packages/core/tools/src/events.ts) 里的 `@mode` 标签声明。输入通过 `followup()`（下一轮）、`steer()`（下一步，唤醒驱动器）和 `inject()`（下一步，不唤醒）进来。

1. `turn()` 追加 `turn/start`。
2. `preStep()` 认领收件箱，跑 `system-prompt/assemble` 瀑布，再跑 `agent/pre-step` 瀑布。它最内层的兜底会加上运行时上下文消息。`reject` 决定会以 `blocked` 原因结束这一轮。
3. 追加 `step/start`。`prepareRequest()` 跑 `agent/request` 瀑布（不能改提供方、模型或 effort），以及 `ctx.llm.prepareCall()`。
4. 写入 `system/message`、`user/message`、`request/header`、`developer/message`（工具增删）和 `request/context`；`deriveMessages()` 构建发给提供方的消息。
5. `llm/stream` 瀑布流式拿回回复；同时发出 `agent/assistant-stream` 帧。
6. 出错结束时：`assistant/attempt`，然后是 `agent/request-error` 瀑布。返回 `{kind:'retry'}` 就在同一步里重来；其他情况抛出 `LlmError`。
7. 成功时：`assistant/message`，然后 `ctx.tools.execute()` 执行工具调用。工具给出的 `additionalContexts` 进入下一步的收件箱。
8. 总会写入 `step/end`。失败步骤里悬而未决的调用由 `ToolCallRecovery`（[repair.ts](../packages/core/session/src/repair.ts)）补上合成的 `tool/result` 事件。
9. 当这一轮可以结束、且下一步收件箱为空时，跑串行的 `agent/turn-stopping` 事件，然后再检查一次收件箱。
10. `turn/end`，然后 `agent/status` 变为 idle。

<a id="loop-sequence"></a>
### 时序图

```mermaid
sequenceDiagram
  participant L as AgentLoop
  participant SP as systemPrompt
  participant H as listeners
  participant M as llm
  participant T as tools
  participant S as session log
  L->>S: turn/start
  L->>SP: system-prompt/assemble
  L->>H: agent/pre-step (nudges, routing, compaction, budgets)
  L->>S: step/start
  L->>H: agent/request
  L->>M: llm/stream
  alt error finish
    L->>S: assistant/attempt
    L->>H: agent/request-error (llm-retry, overflow compaction)
  else reply
    L->>S: assistant/message
    L->>T: tools/pre-execute, approval, guards
    T->>T: tools/execute
    T->>H: tools/post-execute (stop gate, thrash, masking)
    T->>S: tool/result
  end
  L->>S: step/end
  L->>H: agent/turn-stopping (continuation, stop gate)
  L->>S: turn/end
```

<a id="prompt-assembly"></a>
### 提示词组装

[system-prompt](../packages/core/system-prompt/src/index.ts) 维护两张顺序表。`SECTION_ORDERS` 决定可缓存的系统提示词段的位置：`HARNESS_IDENTITY` −1000、`DEPLOYMENT_PERSONA_PREFIX` 0、`PLAN_POLICY` 500、`TEAM_POLICY` 600、`PTC_ONLY` 800、`FILE_REFERENCE` 900、从 `TOOL_BASH` 1000 到 `TOOL_COMPUTER_USE` 3000 的工具段、`MCP_SERVERS` 3100、`TOOLS_SDK` 5000、`DELIVERABLE_FILE_REFERENCES` 9000、`STRUCTURED_OUTPUT` 9900、`HARNESS_SOURCE` 10000、`WEB_SURFACE` 10100 和 `DEPLOYMENT_PERSONA_SUFFIX` 10200。EvenDeeper 的人设文本放在 preset 的 `personaPrefix` 里（顺序 0）。

`CONTEXT_ORDERS` 决定运行时上下文的位置，这部分不进缓存前缀：`WORKING_DIRECTORY` 100、`ENVIRONMENT` 105、`SANDBOX_POLICY` 110、`APPROVAL_POLICY` 115、`SUBAGENT_DELEGATION` 120、`HARNESS_SOURCE` 200、`WEB_SURFACE` 210、`PLUGIN_CLIS` 220。插件用 `getSectionOrder()` / `getContextOrder()` 查顺序；repo map 注册在 `ENVIRONMENT + 1`。

[runtime-context.ts](../packages/core/agent-loop/src/runtime-context.ts) 里的 `RuntimeContextProjection.project()` 把上下文段渲染成一条 `source.kind: 'runtime-context'` 的 `user/message`，包在 system-reminder 块里。只有当各段和上一份快照不同（`deepEqualJson`）时才追加新消息，所以第一步之后，没变的上下文不花任何代价。EvenDeeper 插件发出的提醒（todo 提醒、停止闸门通知、路由通知）是单独的用户消息，带各自的 `source.kind`，通过 `agent/pre-step` 或 `steer()` 插入。

<a id="model-request"></a>
### 模型请求和重试策略

[llm-pi-ai](../packages/llm/llm-pi-ai/src/adapter.ts) 适配 pi-ai 库：`stream()` → `streamWithSnapshot()` → `streamSimple(model, context, options)`。输出上限见[输出预算](#output-budget)。重试策略的 schema 是 [retry-policy.ts](../packages/llm/llm/src/retry-policy.ts) 里的 `RetryPolicySchema`，按提供方在 `retryPolicy` 下配置；[llm-retry](../packages/llm/llm-retry/src/index.ts) 在 `agent/request-error` 上执行它。宕机那部分是 EvenDeeper 加的；见[通宵可靠性](#outage-retry)。

<a id="tool-dispatch"></a>
### 工具分发

[tools](../packages/core/tools/src/index.ts) 里的 `ToolsService` 持有注册表（`register()`）、guard 列表（`guard()`、`checkGuards()`）和 `execute()`。[batch.ts](../packages/core/tools/src/batch.ts) 调度一批调用（`DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10`），追加 `tool/call` 和 `tool/result`。[pipeline.ts](../packages/core/tools/src/pipeline.ts) 里的 `ToolExecutionPipeline.prepare` 按顺序执行：

1. `tools/pre-execute` 瀑布，默认 `{kind:'allow'}`。监听器可以返回 `deny` 或 `ask`。
2. 遇到 `ask` 时，`serviceAsk()` 调用 `ctx.approval.request()`（[user-approval](../packages/interaction/user-approval)）。只有 `allowed-once` 算批准；`rejected`、`cancelled`、`unavailable` 或没有审批服务都变成拒绝。
3. 遇到 `allow` 时跑 `checkGuards()`：同步的 guard 函数，先全局，再 agent 的作用域链；第一个拒绝胜出，任何监听器都撤销不了。
4. 拒绝会变成 `Error: <reason>`，带 `isError: true`。否则由 `tools/execute` 瀑布执行工具。
5. `tools/post-execute` 可以接受、替换或追加上下文；被拒的调用也会经过它。然后发出 `tools/result`。

审批策略来自 base 的 `approval` 行：`DSH_PERMISSION_MODE` 为 `danger-full-access` 时是 `never`，否则是 `ask`。

<a id="turn-stopping"></a>
### 结束一轮

`agent/turn-stopping` 是串行的，没有 `next()`。监听器通过调用 `agent.steer(message)` 来反对停下；`turn()` 会重新检查 `inbox.nextStep`，只要有待处理的内容就再跑一步。因为结果取决于收件箱内容，监听器的顺序无关紧要。要提前结束一轮，`agent/pre-step` 监听器返回 `{kind:'reject'}`（这一轮以 `blocked` 结束），或者某个工具结果设置 `concludesTurn`。

<a id="events"></a>
### 事件，以及 EvenDeeper 在每个事件上挂了什么

| 事件或钩子 | 方式 | EvenDeeper 的监听器 |
| --- | --- | --- |
| `system-prompt/assemble` | 瀑布 | repo map、环境上下文 |
| `agent/pre-step` | 瀑布 | todo 提醒、继续执行的终止、停止闸门的意图识别、Claude mode 路由、压缩压力和换模型检查、步数和运行预算、停滞检测、重复计数重置、MCP 审批弹窗、子目录指令、Claude Code 钩子（`UserPromptSubmit`）、含糊删除分类器 |
| `agent/request-error` | 瀑布 | 宕机重试（llm-retry）、上下文溢出压缩 |
| `tools/pre-execute` | 瀑布 | 权限规则（提前拒绝、ask）、Claude Code `PreToolUse` 钩子 |
| `ctx.tools.guard()` | guard | 权限拒绝和只读模式、打转后的卡住拒绝、恢复规则拒绝、步数预算、Claude mode 的访问和协调者检查、遮蔽密钥和含糊删除的拒绝、browser-tools 的站点审批 |
| `tools/post-execute` | 瀑布 | 停止闸门的文件和检查跟踪、重复和打转检测、Claude Code `PostToolUse`、密钥遮蔽 |
| `tools/result` | emit | 子目录指令的触达记录、Claude mode 根 agent 的检查结果 |
| `fs/write-intent`、`fs/edit-intent`、`fs/delete-intent`、`fs/observed` | 瀑布 / emit | 先读后改 |
| `agent/turn-stopping` | 串行 | 继续执行、停止闸门、Claude Code `Stop` 钩子 |

<a id="mechanisms"></a>
## 3. 机制

<a id="todo-continuation-stop-gate"></a>
### 3.1 todo 提醒、继续执行和停止闸门

包：[tool-todo](../packages/todo/tool-todo/src/index.ts)、[reminder.ts](../packages/todo/tool-todo/src/reminder.ts)、[stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts)。

**计划提醒。** `installTodoReminder` 监听 `agent/pre-step`（前置；它先调用 `next()`，遇到 `reject`、中止或没有 `todo_write` 工具就退出）。当没有未完成的列表时，它对进入这一步的用户消息跑 `looksMultiDeliverable`。这个检测器是词法的，满足任一条件即为真：

- `LIST_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+\S/gm` 匹配 3 次或更多；
- `FILE_TOKEN` 有 3 个或更多不同的匹配（扩展名 2–5 个字符、以字母开头的文件名；只把 `/` 当路径分隔符）；
- `SEQUENCE_WORD = /\b(?:then|after that|afterwards|finally)\b/gi` 匹配 2 次或更多。

然后它追加 `MULTI_DELIVERABLE_REMINDER`（在任何其他工具之前先调用 `todo_write`），这样提醒能赶上第一次模型请求。

**空列表提醒。** 同一个监听器在 `emptyListIntervalSteps` 非零且 `assistantMessagesWithoutList >= emptyListIntervalSteps * 2 ** sent` 时触发，`sent` 是这一轮已经发过的次数，上限 `emptyListMaxPerTurn`。按发布的间隔 2：没有列表 2 步后第一次提醒，再过 4 步第二次，之后不再提醒。状态存在 `todoReminder` 会话投影里，所以恢复会话后依然有效。

**继续执行。** 打开 `continueUntilDone` 后，一个 `agent/turn-stopping` 监听器从 `todos` 投影里读出未完成（非 completed）的事项。它按 agent 记录 `{turn, remaining, stalls}`；同一轮里的一次停止尝试，如果未完成数不少于上一次，`stalls` 就加一，数量下降则清零。第 1–3 次停止 steer “Continue the current request…”；从第 4 次起（`stalls >= 3`）steer “No further progress. Report the concrete blocker…”。另一个 `agent/pre-step` 监听器在 `stalls >= 4` 时返回 `reject`，所以第 5 次停止以 `blocked` 结束这一轮。每条消息都带上 `Open tasks: <JSON>`，截到 8,192 字符。

```ts ignore-check
const stalls = last?.turn === turn && open.length >= last.remaining ? last.stalls + 1 : 0
attempts.set(agent, { turn, remaining: open.length, stalls })
// stalls >= 3: ask for a blocker report; pre-step rejects at stalls >= 4
```

**停止闸门**（开关）。`installStopGate` 用到三个钩子：

- `agent/pre-step` 记录 `requestChars` 和 `editIntent`。`asksForChanges` 在匹配到编辑动词（fix、implement、add、change、update、refactor、write、create、make、remove、delete、rename、modify、edit、build、replace、convert、move、patch、support、repair）且文本不以疑问词开头（`QUESTION`）时为真。
- `tools/post-execute` 针对顶层调用记录改动过的文件（`value.path` + `value.after`，或 patch 的 `operations[].changes[]`）和项目检查。匹配 `CHECK_COMMAND`（`npm|pnpm|yarn|bun test|build|typecheck|check`、`npx tsc|vitest|jest`、`python -m pytest|unittest`、`node --test`、`cargo test|build|check`、`go test|build|vet`、`make test|check|build`、裸的 `pytest|tsc|vitest|jest`）且带数字退出码的命令成为 `lastCheck`；之后任何非检查命令都会设置 `ranAfterCheck`。
- `agent/turn-stopping` 收集发现，每轮最多 `maxRetries` 次：（a）有编辑意图却没有改动文件；（b）打开 `parse` 时，改过的文件解析不过：`.json` 用 `JSON.parse`，`.js/.mjs/.cjs` 用 `node --check`，`.py` 用 `py_compile`，超时为 `parseTimeoutMs`，只在出现 `SyntaxError|IndentationError|TabError` 时算数；（c）打开 `checks` 时，最后一次检查以非零退出且之后没重跑。所有发现合成一条 steer 发出，`source.kind: 'stop-gate'`。

**复查**（开关，`stopGate.review`）。每轮一次：当这一轮够大（改了 2+ 个文件，或改了 1+ 个文件且请求有 300+ 字符，`REVIEW_MIN_REQUEST_CHARS`）时，闸门加上 `REVIEW_FINDING`：重读请求和它提到的任何规格，列出每条需求，包括空输入、缺失输入和非法输入、错误信息、退出码、别名和性能目标，逐条通过运行代码来检查，并说明检查了什么。它和其他发现共用同一条 steer 和 `maxRetries` 预算。

**默认值。** 包默认：全部关闭。发布的 Standard、Claude 和 PTC preset（web-app 和 sdk-preset）：`continueUntilDone: true`、`reminder: {enabled: true, emptyListIntervalSteps: 2, promptNudge: true}`。Cordis preset：只有继续执行。base 和 headless：没有继续执行。停止闸门只在 [papers.patch.yml](../research/uat/papers.patch.yml) 和 [review.patch.yml](../research/uat/review.patch.yml)（`review: true`、`maxRetries: 2`）里打开。

**失败模式。** 用散文写的多交付物请求，提醒抓不到。继续执行看不到从没加进列表、或过早标成完成的工作。编辑意图识别不了 “Can you fix X”（疑问句式）。解析检查只覆盖 JSON、JavaScript 和 Python。闸门每轮最多跑 `maxRetries` 次，所以无视通知的模型最终还是会停。

**测试。** `tests/stop-gate.spec.ts`、`tests/todo-reminder.spec.ts`、`tests/tool-todo.spec.ts`、`tests/integration.spec.ts`（一个停了五次的脚本模型以 `blocked` 结束）和 `tests/continuation-bench.spec.ts`。**证据：** [继续执行基准](../research/benchmarks/continuation.md)（报告第 5.3 节）；[TUNING.md](../research/TUNING.md) 里的 T1 条目。

<a id="read-before-edit"></a>
### 3.2 先读后改和文件状态

包：[fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts)（类 `ObservedStateGate`），在 base 里不分作用域挂载，所以管所有 agent。

**钩子。** `fs/observed`（emit）记录观察；`fs/write-intent`、`fs/edit-intent` 和 `fs/delete-intent`（瀑布）替受管的 agent 作答，不调用 `next()`。状态是按 agent 会话为键的 `WeakMap`，所以每个 subagent 有自己的观察记录。

**谁来记录观察。** `read`（[read.ts](../packages/fs/tool-fs/src/read.ts)）即使是 offset/limit 读取也记录整个文件的版本；`read_image` 记录存在；读不到时记录不存在；`edit` 和 `write` 通过 [mutation-result.ts](../packages/fs/tool-fs/src/mutation-result.ts) 里的 `mutationResult` 记录写入后的版本；patch 记录新增、更新、移动和删除。shell 命令什么都不记录。

**算法。** 写一个看到过存在的文件，变成在观察到的版本上 `replaceIfVersion`；写一个没看到过的文件变成 `createIfAbsent`。编辑和删除要求有“存在”的观察，否则是 `FS_NOT_OBSERVED`。版本来自 [file-operations](../packages/util/file-operations/src/index.ts) 里的 `versionOf`：取自 bigint stat 的 `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`，不是内容哈希。不匹配时抛出 `FS_STALE_VERSION`。[error.ts](../packages/fs/tool-fs/src/error.ts) 里的 `remediateFsError` 把它们改写成 “file has not been read — read the file, then retry” 和 “re-read the file, then retry”。编辑和写入成功后，结果末尾带上 `FILE_STATE_CURRENT_NOTE`（“file state is current in your context — no need to read it back”），而且因为记录了写入后的版本，下一次编辑不需要重读。

**失败模式。** 只用 `cat` 读过的文件，在 `read` 看到之前不能编辑。读过之后用 shell 写入会让版本过期，这正是预期的拒绝。检查和写入之间没有锁，所以夹在中间的并发写入抓不到。

**测试。** `packages/fs/fs-observation-policy/tests/policy.spec.ts`。

<a id="permission-rules"></a>
### 3.3 权限规则、设置分层和文件夹信任

包：[tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts)，以及 [rules.ts](../packages/guard/tool-permission-rules/src/rules.ts)、[settings.ts](../packages/guard/tool-permission-rules/src/settings.ts) 和 [shell.ts](../packages/guard/tool-permission-rules/src/shell.ts)。

**规则语法**（`parseRule`）。`Tool` 或 `Tool(spec)`。shell 规格：`prefix:*` 匹配前缀本身或前缀后跟空格；否则 `*` 是通配符；否则精确匹配（只有 pwsh 不区分大小写）。路径规格用 picomatch，`dot: true`；`//abs` 表示绝对路径。从设置文件读出的规则会映射 Claude 工具名（`CLAUDE_TOOLS`、`fromClaudeRule`）：`Bash` → bash + pwsh，`Edit` → edit + write + str_replace_editor，`Read` → read + read_image，`WebSearch` → web_search + web_research，等等。

**求值**（`evaluate`）。先 deny（`PERMISSION_RULE_DENIED`），再只读检查，再 ask，再 allow；部分匹配或不安全的 allow 变成 ask；没匹配的调用按 `unmatched`（默认 `pass`）处理。deny 和 ask 匹配顶层和嵌套的简单命令；allow 要求每条顶层命令都匹配且没有不安全结构。deny 注册为 `ctx.tools.guard()`，所以后面的策略没法覆盖它；`tools/pre-execute` 监听器也会提前拒绝，这样在注定被拒之前不会弹出审批。

**shell 筛查**（`screenShellCommand`、`split`）。命令按换行、`;`、`&&`、`||`、`|` 和后台 `&` 拆分。不安全结构：`$()`、反引号、进程替换、pwsh 的 `@()` 和脚本块、bash 的命令组、pwsh 调用运算符、重定向到描述符或空设备以外的输出、管道接入解释器（sh、bash、python、node、iex、sudo、xargs、eval、source……）、环境变量赋值前缀，以及不配对的引号。

**归一化**（`restrictingVariants`，只用于 deny 和 ask，所以永远不会放宽 allow）。git：去掉开头的全局选项（带值的 `-C`、`-c`、`--git-dir`、`--work-tree`、`--namespace`；`--no-pager`、`--bare`），所以 `git -C x push` 会匹配 `git push:*`。rm：bash 的 `rm` 在某个词是 `--recursive` 或匹配 `/^-[^-]*[rR]/`（`-rf`、`-fR`、`-r -f`）时算递归；pwsh 的 `rm`、`ri`、`del`、`erase`、`Remove-Item`、`rd`、`rmdir` 带 `-Recurse` 的前缀时算递归；两者都改写成 `rm -r <operands>`。

**审批关闭时**（`unattended`）。审批策略为 `never` 时，沙箱是 `danger-full-access` 就放行 ask，否则以 `PERMISSION_APPROVAL_REQUIRED` 拒绝：报告你要跑什么然后停下。**plan mode：** 在 `readOnly.when: plan-mode` 下，只有 `DEFAULT_READ_ONLY_ALLOW`（读工具、网页工具、`ls`、`git status`、`Get-Content` 这类只读 shell 命令）能通过；其余的拿到 `READ_ONLY_MODE_DENIED`。

**设置分层。** 规则来自行配置、用户文件 `settingsPath`（base 里是 `$DSH_HOME/settings.json`），以及项目文件 `.claude/settings.json`、`.evendeeper/settings.json`、`.claude/settings.local.json`、`.evendeeper/settings.local.json`，按最近的带 `.git` 的祖先目录解析。`SettingsRuleCache` 在文件的 mtime 或大小变化时重读。每一层都只会增加规则。

**文件夹信任。** 只有当用户文件的 `trustedProjects` 列出了项目根目录（按 realpath 比较，Windows 上转小写）时，项目的 allow 规则才生效；项目文件自己的 `trustedProjects` 会被忽略。所以不受信任的仓库可以加 deny 和 ask 规则，但不能放行任何东西，也不能取消用户的规则。[hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts)（`layersFor`）在运行项目钩子之前做同样的信任检查。

**默认值。** base 自带的 ask 规则覆盖 `git push`、`git reset --hard`、`git clean`、`git checkout --`、各种递归 `rm` 写法、`npm|pnpm|yarn publish`、`gh pr merge`、`gh release create`、`docker push`、`kubectl apply|delete`、`terraform apply|destroy`，以及 pwsh 的 `Remove-Item -Recurse` 写法，`readOnly.when: plan-mode`，以及包默认的 `unmatched: pass`。这一行的节选：

```yaml
- id: tool-permission-rules
  name: '@deepseek-ai/dsh-tool-permission-rules'
  config:
    settingsPath: !!js dshHomePath('settings.json')
    ask:
      - 'bash(git push:*)'
      - 'bash(rm -rf:*)'
      - 'pwsh(Remove-Item *-Recurse*)'
```

**失败模式。** 规则是词法的：`sudo rm -rf`、`env rm` 和 `xargs rm` 不会被归一化；被放行的解释器什么都能做；别名和符号链接不会被解析。隔离请用沙箱。

**测试。** `tests/plugin.spec.ts`（deny 优先于 allow、plan mode、分层、报告并停下、信任、git/rm 归一化）、`tests/shell.spec.ts`、`tests/settings.spec.ts`；`hooks-claude-code/tests/bridge.spec.ts`（信任矩阵）。**证据：** 报告第 5.8 节（审批关闭时 `git push` 被拒；完全访问下被仓库的 deny 规则拒绝）。

<a id="hooks"></a>
### 3.4 Claude Code 钩子

[hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts) 从 `$DSH_HOME/settings.json`（以及受信任的项目文件）读取 `hooks`，并在这些时机运行：`agent/created`（`SessionStart`）、`agent/pre-step`（`UserPromptSubmit`）、`tools/pre-execute`（`PreToolUse`，可以拒绝）、`tools/post-execute`（`PostToolUse`）、`agent/turn-stopping`（`Stop`，可以逼它再走一步），以及 `subagent/start|end`。payload 里带 Claude 工具名和 `dsh_tool_name`。没有设置文件时什么都不注册。测试：`tests/bridge.spec.ts`、`tests/config.spec.ts` 和覆盖率测试。

<a id="loop-control"></a>
### 3.5 重复提醒、打转、恢复和停滞

包：[repeat-tool-reminder](../packages/guard/repeat-tool-reminder/src/index.ts)、[thrash.ts](../packages/guard/repeat-tool-reminder/src/thrash.ts)、[progress.ts](../packages/guard/repeat-tool-reminder/src/progress.ts)。

**重复提醒**（上游，`tools/post-execute`）。顶层调用按名字加规范化后的参数作为键；在阈值 `[3,5,8]` 时以 `additionalContexts` 通知的形式加一条提醒。`agent/pre-step` 上出现用户消息时清空所有链。

**打转**（`ThrashDetector`，开启）。*回退：* 按路径对 edit 和 write 结果的 `before`/`after` 内容取 sha256；一个出现过的 `after` 算一次重访，重访次数达到 `revertRepeats`（2）时触发。*失败：* 出错的结果或非零退出；签名（`failureSignature`）取最多 5 行匹配 `error|fail|assert|exception|panic|traceback|cannot|undefined|expected` 的行（否则取最后 5 行），数字换成 `#`，最长 400 字符。只有在同一命令、同一签名的上次失败之后至少有一次文件编辑，连续计数才会增加，达到 `failureRepeats`（3）时触发，也就是中间夹着编辑的四次失败运行。

**升级**（`escalate`，开启）。一轮里的第一个发现是一条提醒。下一个发现会被替换成 `STUCK_INSTRUCTION`（说你卡住了），此后一个 guard 以 `TOOL_LOOP_STUCK` 拒绝所有工具。如果模型还要调工具，下一个 pre-step 返回 `reject`，这一轮结束。

**恢复**（开关，`recovery.enabled`）。`ProgressTracker.refuses` 加一个 guard，当 `[工具, 空白归一化后的命令]` 等于上一次以非零退出的命令时拒绝它（`TOOL_REPEAT_FAILED`）。任何一次通过文件工具的成功改动，或者另一条以 0 退出的命令，都会解除拒绝。匹配 `MISSING_ARTIFACT`（ENOENT、cannot find module、command not found、“is not recognized”）的输出会追加 `MISSING_ARTIFACT_HINT`，每条不同的行只追加一次。

**停滞**（开关，`stall.enabled`，`steps` 8）。一步如果既没改文件，也没跑自上次用户消息以来没见过的命令，就算空转。空转满 8 步时，每条用户消息发一次通知（“You've explored for N steps without changing anything…”），前提是有未完成的 todo 或尝试过编辑。

**默认值。** base：阈值 `[3,5,8]`、`exclude [todo_write, team_task_update, update_goal]`、`restartCountAfter [wait_agent, job_output, ask_user_question]`、`thrash {enabled: true, revertRepeats: 2, failureRepeats: 3}`、`escalate: true`。恢复和停滞只在 [papers.patch.yml](../research/uat/papers.patch.yml) 里打开。

**测试。** `tests/repeat-tool-reminder.spec.ts`、`tests/thrash.spec.ts`、`tests/progress.spec.ts`。

<a id="subagent-step-budget"></a>
### 3.6 subagent 步数预算

[step-budget.ts](../packages/subagent/subagent/src/step-budget.ts)，`attachReportBudget`，由 subagent 管理器里的 `attachStepBudget` 挂到进程内子 agent 上。配置 `maxSteps`（默认 15，0 表示关闭）。第 15 步时在 `agent/pre-step` 上加入 `budgetNotice`，要求在 “Done”、“Remaining” 和 “Findings” 下写报告；之后一个 guard 拒绝除结构化输出以外的所有工具，超过通知步 + 1 的步会被拒绝（停止原因 `refusal`）。headless 的根预算复用同一条通知。测试：`tests/step-budget.spec.ts`。

<a id="compaction"></a>
### 3.7 压缩：manifest、结构化摘要、裁剪器

包：[compaction-basic](../packages/compaction/compaction-basic/src/index.ts)、[config.ts](../packages/compaction/compaction-basic/src/config.ts)、[manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts)、[summarizer.ts](../packages/compaction/compaction-basic/src/summarizer.ts)。

**钩子。** `agent/pre-step` 先做换模型检查，再 `compactIfNeeded('pressure')`。遇到 `CONTEXT_WINDOW_EXCEEDED` 的 `agent/request-error` 会跑 `compactIfNeeded('context-overflow')` 并返回 `{kind:'retry'}`，每个 agent 最多 `maxOverflowRetries`（1）次。

**预算**（`resolveCompactSpec`）。`messageBudget = contextWindow − reservedCompletionTokens`；`pressureBudget = messageBudget − headroomTokens`；`threshold = floor(min(contextWindow × thresholdRatio, pressureBudget))`；`retain = floor(messageBudget × retainRatio)`。默认值：`thresholdRatio` 0.8、`retainRatio` 0.16、`headroomTokens` 65,536、`compactionRetries` 1。超过阈值时先调用工具结果裁剪器，再量一次，然后把最旧的一段压缩到 `retain` 以内。

**manifest**（`buildManifest`，开启）。摘要检查点带着若干块内容，之后每次压缩都会解析回来，所以它们能扛过多次摘要：

- `<original-request>`：第一条用户消息，最长 `manifestRequestChars`（默认 0，关闭）；
- `<goal>` 和 `<open-todos>`，来自 `goal` 和 `todos` 投影（`manifestGoal`、`manifestTodos`，默认关闭）；
- `<recent-files>`：取自工具参数的路径（`file_path`/`path`，带行范围），最近的在最后，最多 `manifestFiles`（20）个；
- `<latest-failure tool="…">`：最后一个出错结果或 `[exit code: N≠0]`，同名工具之后成功一次就清除，尾部最多 `manifestOutputChars`（2000）。

recent-files 块只列路径，附一句 “Re-read a file only when you need its current content”；它不会把文件内容重新附上。

**结构化摘要**（开关，`summaryTemplate: structured`）。`STRUCTURED_HEADINGS`：Goal、Constraints、Completed Actions、Active State、Blocked、Key Decisions、Errors & Fixes、Relevant Files、Critical Context。如果这一段里已经有检查点，指令就变成 “update the PREVIOUS SUMMARY”。指令是重放对话之后的最后一条用户消息，所以能复用提供方的前缀缓存。

**换模型。** 摘要器用最近一条助手消息的路由；如果换模型之后那条路由解析不了，就由目标模型来做摘要。以前这种情况会以 `MODEL_SWITCH_COMPACTION_FAILED` 失败。

**工具结果裁剪器**（[compaction-tool-result-pruner](../packages/compaction/compaction-tool-result-pruner/src/config.ts)）。它是被压缩调用的服务，不是事件监听器。*截断*（默认）：超过 `thresholdChars`（8192）的文本结果保留 `headChars`（4096）和 `tailChars`（1024）。*存根*（开关，`mode: stub`），只作用于最新 `protectRecent`（8）个结果之外：和后面某个结果完全相同的结果变成一行反向引用；`stubMinChars`（2000）字符或更长的结果通过 `spillStore.saveText` 保存，换成带定位符的一行存根；标签来自 [stub.ts](../packages/compaction/compaction-tool-result-pruner/src/stub.ts) 里的 `summarizeArguments`。每次替换都保留调用 id，所以调用/结果对保持完整。

**默认值。** 发布的 bundle 用包默认值（manifest 的文件和失败部分开启；请求、todo、目标、结构化模板和存根关闭）。[papers.patch.yml](../research/uat/papers.patch.yml) 打开 `manifestRequestChars: 2000`、`manifestTodos`、`manifestGoal`、`summaryTemplate: structured` 和 `mode: stub`。

**测试。** `compaction-basic/tests/compaction-basic.spec.ts`（manifest、结构化和换模型几组）、`manual-compaction.spec.ts`、`compaction-loop-repro.spec.ts`；裁剪器的 `tests/stub.spec.ts`、`tests/tool-result-pruner.spec.ts`。**证据：** 一次实测在多步之间复用了 12,595 个缓存 token（报告 5.8）。

<a id="output-budget"></a>
### 3.8 输出预算、窗口探测和采样参数

包：[llm-pi-ai](../packages/llm/llm-pi-ai/src/config.ts)。

**输出预算。** `DEFAULT_MAX_TOKENS = 32_000`（原来是 128,000），用于条目和目录都没给出大小的模型。然后 pi-ai 的 `clampMaxTokensToContext` 给每个请求封顶：`margin = max(4096, ceil(input × 0.15))`，`room = window − input − margin`，当 `room < 32768` 时 `room = min(32768, window − input − 4096)`；请求要的是 `min(maxTokens, max(1, room))`。

**窗口探测**（开关，`discoverLimits`）。[adapter.ts](../packages/llm/llm-pi-ai/src/adapter.ts) 里的 `discoverLimits` 和 [discovery.ts](../packages/llm/llm-pi-ai/src/discovery.ts) 每条路由读一次模型列表，超时 10 秒（OpenAI 兼容的 `GET {baseURL}/models`、Anthropic 的 `/v1/models`、Gemini 的 `models`）。窗口字段：`contextWindow`、`context_window`、`context_length`、`max_model_len`、`max_context_length`（Gemini 是 `inputTokenLimit`）；模态来自 `architecture.input_modalities`。有效窗口取配置值和上报值中较小的一个。读取失败时保留配置的限制。

**缓存和思考。** [cache-options.ts](../packages/llm/llm-pi-ai/src/cache-options.ts) 里的 `cacheOptions` 在 `anthropic-messages` 上发送保留期 `short`，除非另有配置。`historyReasoning: current-turn` 会去掉已完成轮次里的思考（默认 `all`）。

**采样参数**（开关）。每个模型条目的 `samplingParams` 和 `samplingParamsByThinkingLevel`（[catalog.ts](../packages/llm/llm-pi-ai/src/catalog.ts)），是按线上字段名为键的字典。pi-ai 在 OpenAI 兼容协议上合并 `{...samplingParams, ...byThinkingLevel[effort], ...request}`。发布的 bundle 里没有设置；[sampling.patch.yml](../research/uat/sampling.patch.yml) 设置 temperature 0.6、top_p 0.95、top_k 20，并为思考 `off` 单独设一组。说明：[SAMPLING.md](../research/SAMPLING.md)。

**测试。** `llm-pi-ai/tests/discovery.spec.ts`、`adapter.spec.ts`（列表读取的开关、按思考级别切换采样参数）、`cache-options.spec.ts`。**证据：** 请求里的 `max_completion_tokens` 从 128,000 变成 32,000；打开探测后，配置的 1,000,000 窗口被限制到 183,568（报告 5.8）。

<a id="headless-budgets"></a>
### 3.9 headless 预算和恢复

包：[headless](../packages/bundle/headless/src/budget.ts)、[startup.ts](../packages/bundle/headless/src/startup.ts)。

**预算。** `--max-steps <n>`、`--max-tokens-total <n>` 和 `--timeout <duration>`（`parseDurationMs`，`^\d+(ms|s|m|h)?$`，裸数字表示秒）；命令行参数优先于行配置 `maxSteps`/`maxTokensTotal`/`timeoutMs`。`createRunBudget` 只统计根 agent：步数按 `step/start` 事件算，token 是 `assistant/attempt` 和 `assistant/message` 用量里的输入 + 输出（包括重试的尝试），时间从提交任务开始算。到上限时 `attachReportBudget` 注入 Done/Remaining/Findings 通知并拒绝工具。`--json` 输出里的 `final.reason` 是 `max_steps`、`max_tokens_total` 或 `timeout`（[json-stream.ts](../packages/bundle/headless/src/json-stream.ts) 里的 `BudgetFinalReason`）；stderr 写着 “run budget reached; the answer is a partial report”；退出码是 1。限制在步与步之间生效，所以一次运行可能多跑一步。

**恢复。** `headless --session-id <id>` 经过 [headless index.ts](../packages/bundle/headless/src/index.ts) 里的 `resolveAgent()`（同一个 preset、不是 subagent、cwd 一致）和 `agents.resume()`。以写模式打开时，[session-data-persisted](../packages/session/session-data-persisted/src/index.ts) 给被中断的轮次追加收尾事件：每个悬而未决的调用都得到一个合成的 `tool/result`，带 `isError: true`；如果它的 `tool/call` 已经记入日志，错误码是 `TOOL_OUTCOME_UNKNOWN`（“Its outcome is unknown… Do not retry blindly”），否则是 `TOOL_NOT_STARTED`（[repair.ts](../packages/core/session/src/repair.ts) 里的 `ToolCallRecovery`）。已完成的调用和 todo 状态都会保留。这是上游的行为；EvenDeeper 只是在杀进程的场景下测试了它。

**测试。** `headless/tests/budget.spec.ts`、`startup.spec.ts`、`json-stream.spec.ts`、`headless.spec.ts`。**证据：** `--max-steps 2` 在写完一个文件后带着部分报告停下（报告 5.8）；以及下面的浸泡测试。

<a id="outage-retry"></a>
### 3.10 通宵可靠性：宕机重试

schema 是 [retry-policy.ts](../packages/llm/llm/src/retry-policy.ts) 里的 `RetryPolicySchema`；执行者是 [llm-retry](../packages/llm/llm-retry/src/index.ts) 里挂在 `agent/request-error` 上的 `recover`。

**默认值。** `maxRetries` 5；`retryableCodes` 为空响应、非法工具参数、限流、服务器错误、超时、传输错误；`backoff {initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0.1}`；`outage {budgetMs: 1800000（30 分钟）, maxDelayMs: 180000（3 分钟）, codes: RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT}`。`budgetMs: 0` 关闭宕机重试。

**算法。** 前 `maxRetries` 次是计数重试。之后，如果模式是 `normal` 且错误码属于宕机错误码，只要 `remainingMs = budgetMs − (now − since) > 0` 就继续，`since` 是这条重试链第一次 `llm/retry` 的时间（存在 `llmRetry` 投影里，在 `step/start` 和 `turn/end` 时重置）。延迟是 `min(initialDelayMs × 2^(retry−1), maxDelay) × (1 ± jitter)`，宕机时 `maxDelay = max(backoff.maxDelayMs, outage.maxDelayMs)`，默认就是 3 分钟；最后一次重试会被压到 `remainingMs` 以内。`Retry-After` 不超过 `maxDelay` 时原样使用，更大时只在放得进 `remainingMs` 时才用。每次重试追加 `llm/retry`，等待（可取消），追加 `llm/retry-started`，然后返回 `{kind:'retry'}`。对于宕机错误码，3 分钟上限从第一次重试起就生效，所以延迟大约是 0.5、1、2、4、8、16、32、64、128 秒，之后一直是 180 秒，直到预算用完；长时间宕机后，服务器恢复了，agent 还可能最多闲置一整个延迟。

**证据。** 在[浸泡测试](#soak)里，旧策略在拒绝连接 22 秒后就挂了；新策略下 4/4 次运行扛过了 30 秒拒绝连接、3 分钟 503、被切断的流和一次杀进程（报告 5.9）。

<a id="mcp"></a>
### 3.11 从 .mcp.json 加载 MCP

mcp-manager 里的 [claude-servers.ts](../packages/mcp/mcp-manager/src/claude-servers.ts)。

**来源。** 用户的 `mcpServers` 来自 `settingsPath`；项目的 `.mcp.json`、`.claude/settings.json`、`.claude/settings.local.json`（后面的文件胜出；项目胜过用户）。`toEntry` 把 stdio 映射为 `{command, args, env}`，http 映射为 streamable-http；拒绝 `sse`；`${VAR}` 和 `${VAR:-default}` 从环境变量展开；项目服务器不能用 `${credential:…}`。

**审批。** 用户服务器在加载时注册。项目服务器在 `enableAllProjectMcpServers` 为真，或名字在 `enabledMcpjsonServers` 里且不在 `disabledMcpjsonServers` 里时注册；这些键只从用户文件读取，所以仓库没法批准自己的服务器。否则一个 `agent/pre-step` 监听器通过 `ctx.approval.request({toolName: 'mcp'})` 询问：`allowed-once` 注册服务器；`rejected` 或 `unavailable` 让它保持关闭；`cancelled` 稍后再问。被批准的服务器的工具从下一步开始出现。

**按会话的项目根目录**（`sessionProjectRoots`，web-app 和桌面端开启）。每个会话的项目根目录是它工作目录最近的带 `.git` 的祖先。服务器在那个根目录下第一个 agent 创建时注册，以根目录作为 stdio 的 `cwd`，在最后一个 agent 释放或移走时注销。其他根目录的 `mcp__<name>__` 工具通过 `tools.restrict({deny})` 对每个 agent 隐藏；审批按根目录和名字记住。headless 用 `projectRoot: process.cwd()`，而且没有审批应答者，所以它拿到的是用户服务器和预先批准的项目服务器。

**测试。** `mcp-manager/tests/claude-servers.spec.ts`、`tests/claude-servers-sessions.spec.ts`。**证据：** 一个 `.mcp.json` 回声服务器把 `hello-mcp` 返回给了 agent（报告 5.8）。

<a id="instructions"></a>
### 3.12 指令文件

[agent-instructions](../packages/context/agent-instructions/src/config.ts) 在第一次请求之前，从项目根目录到 cwd 之间的每个目录加载 `AGENTS.md`、`CLAUDE.md`、`EVENDEEPER.md` 以及对应的 `.local.md`；内容相同的重复文件会合并。懒加载（[index.ts](../packages/context/agent-instructions/src/index.ts)）监听 `tools/result`：一次成功的 `read`、`write` 或 `edit`，或 `grep` 的命中，会把 cwd 以下的目录排进队列；在 `step/end` 时认领，下一个 `agent/pre-step` 拼进一条带新文件的 system-reminder 消息。发布的 `maxBytes` 是每条链 65,536。测试：`tests/agent-instructions.spec.ts`、`tests/evendeeper-candidates.spec.ts`。

<a id="web"></a>
### 3.13 网页：SSRF 防护、fetch、搜索和 web_research

**SSRF 防护**（[netguard.ts](../packages/web/web-fetch-http/src/netguard.ts)，由 [provider.ts](../packages/web/web-fetch-http/src/provider.ts) 里的 `HttpFetchProvider.requestOnce` 使用）。对于不在 `allowPrivateNetwork` 或 `allowedHosts` 范围内的请求，`assertVisiblyPublic` 拒绝非公网 IP 字面量和 `localhost` 名字。直连路线用一个 undici `Agent`，其 `connect.lookup = guardedLookup(dns.lookup)`：它解析出所有地址，只要有一个不是公网地址就以 `WEB_BLOCKED_URL` 失败。因为检查发生在 socket 连接内部，被检查的地址就是被连接的地址，这就挡住了 DNS 重绑定。屏蔽的 IPv4：0/8、10/8、100.64/10、127/8、169.254/16（云元数据）、172.16/12、192.0.0/24、192.0.2/24、192.88.99/24、192.168/16、198.18/15、198.51.100/24、203.0.113/24、224/4、240/4。屏蔽的 IPv6：::/96、100::/64、2001:2::/48、2001:db8::/32、fc00::/7、fe80::/10、fec0::/10、ff00::/8；NAT64 和 6to4 地址按它们携带的 IPv4 地址判断。重定向是手动的：每一跳都重新校验，跨源重定向以 `WEB_REDIRECT_BLOCKED` 失败，每一跳都会再过一遍防护和 robots 检查。走代理时只做字面量检查。测试：`web-fetch-http/tests/guard.spec.ts`。

**web_fetch**（[fetch.ts](../packages/web/tool-web/src/fetch.ts)）。参数 `url`、`start_index`（0）、`max_length`（默认 20,000，最大 50,000）、`format`（`main`、`full`、`raw`）。分页都从同一份缓存的渲染结果里切，所以一次读取的所有页面来自同一个快照；页脚写明从哪个 `start_index` 继续。[extract.ts](../packages/web/tool-web/src/extract.ts) 里的 `extractMainContent` 选 `main`/`[role=main]`，或文本最多且有 200+ 字符的 `article`，否则选 `body`，去掉导航、表单、脚本和样板 class，不足 200 字符时退回 `full`，用 turndown 转换。`MAX_CONVERSION_DEPTH = 512` 限制转换开销；更深的文档返回一行固定的省略说明。robots.txt（[robots.ts](../packages/web/web-fetch-http/src/robots.ts)）遵循 RFC 9309，最长匹配优先，user agent 为 `EvenDeeper`，401/403/5xx 视为全部禁止，每个源缓存 1 小时。[host-limits.ts](../packages/web/web-fetch-http/src/host-limits.ts) 里的 `HostRateLimiter` 是按主机的令牌桶（1/秒，突发 3）；429 和带 `Retry-After` 的 503 在 10 秒以内会等一次。限制：响应 5 MB、超时 30 秒、重定向 5 次、响应缓存 5 分钟。

**搜索提供方**（[web-search-open](../packages/web/web-search-open/src/providers.ts)）。SearXNG（`searxng.baseUrl`，默认为空）、Brave（`BRAVE_API_KEY`）和 Tavily（`TAVILY_API_KEY`）；每个都只在配置后可用。[web](../packages/web/web/src/index.ts) 里的 `selectSearchProvider` 优先用配置的 `searchProvider`，其次在 DeepSeek 路由上用 DeepSeek 搜索，再次用唯一可用的开放提供方。`searchAll` 并发查询每个就绪的提供方，丢掉失败的。

**web_research**（[research.ts](../packages/web/tool-web/src/research.ts)，`runResearch`）。搜索和 fetch 都就绪时可见。

1. 每个查询都并发走一遍 `searchAll`（`Promise.allSettled`）。
2. `rankCandidates` 按归一化 URL 去重（去掉片段、跟踪参数和末尾斜杠），按返回这个 URL 的不同查询数 + 不同提供方数排序，再按最佳排名，每个站点最多保留 `perDomain`（2）个。
3. 前 `readPages`（12）个以 `concurrency` 6 抓取，每个 `pageTimeoutMs` 10 秒，同样经过防护、robots 和限速。
4. `splitPassages` 去掉文末部分（References、See also），按段落再按句子边界切成最多 900 字符的段落，丢掉不足 80 字符的碎片。
5. `bm25Scores` 用问题加所有查询给段落打分：Okapi BM25，k1 = 1.2、b = 0.75、idf = ln(1 + (N − df + 0.5)/(df + 0.5))；`tokenize` 去掉停用词，把中日韩和泰文连续字符切成字符二元组。保留得分大于 0 的段落，每个来源最多 3 段，总计在 `passageBudgetChars`（8,000）以内。
6. 输出：编号 `[n]` 的来源、按来源分组的段落、读到的、失败的和没读的站点，以及 `cite sources as [n](url)`。总超时 60 秒；最多 8 个查询（提示词要求 3–6 个）。

结果的 `presentationMeta.hosts` 驱动 [HostChips.tsx](../packages/client/ui-tool/src/client/tool/components/HostChips.tsx) 里的站点标签（显示 7 个加 “N more”）。测试：`tool-web/tests/research.spec.ts`、`tool-web.spec.ts`、`fetch-paging.spec.ts`；`web-search-open/tests/providers.spec.ts`。**证据：** 报告 5.8 里的 SSRF 和分页实测；[本地 SearXNG overlay](../research/uat/searxng.patch.yml)。

<a id="repo-map"></a>
### 3.14 repo map

包：[repo-map](../packages/context/repo-map/src/index.ts)、[map.ts](../packages/context/repo-map/src/map.ts)。开关（base 里 `enabled: false`）。

**钩子。** 在 `ENVIRONMENT + 1` 注册运行时上下文条目 `repo-map:outline`，在 `system-prompt/assemble` 时填充。打开 `refreshOnChange` 后，当目录里某个文件以新版本出现、被删除或从没被发现过时，`fs/observed` 把地图标脏；下次组装时重建。

**算法**（`buildRepoMap`）。文件来自 `git ls-files --cached --others --exclude-standard`（兜底：遵循根目录 `.gitignore` 的目录遍历），去掉 vendor、构建产物、锁文件和二进制文件，浅的在前，最多 `maxFiles`（2000）个，每个文件只在不超过 512 KiB 时才读。`extractSymbols` 取第 0 列的声明：JS/TS 的导出名、Python 的 `def`/`class`/全大写常量，以及一个适用于 Go、Rust、Java、C 系、C#、Ruby 和 PHP 的通用模式；每个文件最多 `maxSymbols`（12）个。**排序：** `refs` 是 import 这个文件（相对 JS 说明符，补扩展名和 `/index` 解析；Python 模块 import）或提到它某个独特名字（4+ 字符、最多被 2 个文件定义，并且大小写混合、含 `_` 或数字，或 8+ 字符）的其他不同文件数。文件按 refs 降序，再按大小降序，再按路径排序。`renderMap` 一整行一整行地加 `path [N refs]: symbols`，直到下一行会超过 `maxChars`（4000，约 1k token）。

**失败模式。** 每次刷新都会重发运行时上下文块；shell 命令写的文件，要等文件工具观察到变化才会被注意到。测试：`repo-map/tests/repo-map.spec.ts`。overlay：[repomap.patch.yml](../research/uat/repomap.patch.yml)；见 [TUNING.md](../research/TUNING.md) 里的 T2。

<a id="claude-mode"></a>
### 3.15 Claude mode

包：[claude-mode](../packages/preset/claude-mode/src/classify.ts)，挂在 web-app 和 sdk-preset 的 Claude preset 里，配置 `provider: spawn`、`toolName: agent`、`maxParallelWorkers: 3`。

**路由**（`classifyTurn`，不调用模型）。打分信号：`multi-deliverable`（`looksMultiDeliverable`，+1）、`conjoined-actions`（2+ 个 “, and / then / ;” 加动作动词，+1）、`long-list`（5+ 个列表项，+2）、`large-scope`（refactor、migrate、port、end-to-end、across all、whole repo、from scratch……再加一个改动动词，+2）、`long-request`（改动动词且 600+ 字符，+2）。得分 ≥ 2 路由到 **coordinate**；否则不是请求的提问路由到 **answer**；否则 **direct**。它在根 agent 有新用户文本的步上跑在 `agent/pre-step` 里，并注入一条路由通知。

**类型化 agent**（[types.ts](../packages/preset/claude-mode/src/types.ts)）。`explore`（只读，通过 `agent-instructions/omit` 不给项目指令）、`plan`（只读）、`worker` 和 `general`（全部工具）。只读由一个 `ctx.tools.guard()`（`accessDenial`）强制执行，它只放行 tool-permission-rules 里的 `DEFAULT_READ_ONLY_ALLOW`，并解析 shell 命令；`Set-Content` 不在 pwsh 白名单里，所以会以 `READ_ONLY_AGENT` 被拒。agent 类型写进子 agent 的第一条消息，并由 `claudeModeAgentType` 投影保存，所以恢复会话后依然有效。

**自定义 agent**（[agents.ts](../packages/preset/claude-mode/src/agents.ts)，`parseAgentFile`）。`.claude/agents` 和 `.evendeeper/agents` 里的文件（项目文件覆盖 `$DSH_HOME/agents` 里的用户文件），frontmatter 有 `name`（`/^[a-z][a-z0-9-]{0,31}$/`）、`description`、可选的 `tools`（从 Claude 名字映射；以 `TOOL_NOT_ALLOWED` 强制执行）和可选的 `model`（只有 `provider/model` 会变成路由；别名沿用父 agent 的）。正文就是指令；其他字段被忽略。

**协调者 guard**（[coordinator.ts](../packages/preset/claude-mode/src/coordinator.ts)）。`PARALLEL_LIMIT`（3 个运行中的 worker，或同一事项重复委派）、`REDELEGATION_LIMIT`（部分完成之后最多再委派 1 次）、`COORDINATED_EDIT`（打开 `enforceCoordination`，默认 true，根 agent 在 coordinate 路由上不能编辑文件）。`todo_write` 把委派出去的事项标成完成时，除非 worker 的结论是 `verified`，或事项结算后根 agent 跑过一次通过的检查，否则以 `COMPLETION_WITHOUT_EVIDENCE` 拒绝。[report.ts](../packages/preset/claude-mode/src/report.ts) 里的 `parseReport` 在子 agent 已完成、`Remaining` 为空、`Evidence` 匹配 `CHECK`（一段代码，或 ran、exit code、passed、failed、ok、`N tests` 之类的词）时给出 `verified`。根 agent 的 shell 结果在 `isError`、`[exit code: N≠0]`、超时或信号时算失败的检查。

**ledger 选项**（开关，来自 GVS5H 论文）。`ledger.enabled` 加 `ledger.dir` `.evendeeper/run`（每个会话一个 `plan.md` 和 `notes.md`，上限 4,000 和 8,000 字符，追加到非 explore 的任务说明里）、`noProgressGuard`（最后两条证据字符串完全相同时拒绝）、`roundBudget`（每个会话的委派次数）、`finalizer`（超出预算再允许一次委派）、`verifier`（每个事项之后都要求根 agent 跑一次通过的检查）、`cutoffNotes`、`brainstorm`。

**精简开关**（[lean.ts](../packages/preset/claude-mode/src/lean.ts)，0 表示关闭）。`exploreBudget`（coordinate 路由上根 agent 的 read/grep/glob 调用次数，超出就 `EXPLORE_BUDGET`，委派一次就重置）、`briefMinChars`（`THIN_BRIEF`，附一份目标/文件/约束/完成标准/验证的检查单）、`escalateSteps`/`escalateFiles`（在 direct 路由上提示一次改用 coordinate）、`reportMaxChars`（`digestReport` 在报告各部分之间分配预算，并把全文存到文件）。

**测试。** `claude-mode/tests/access.spec.ts`、`agents.spec.ts`、`classify.spec.ts`、`coordinator.spec.ts`、`lean.spec.ts`、`lean-wiring.spec.ts`、`report.spec.ts`。overlay：[research/uat](../research/uat/) 下的 `claude-mode`、`claude-mode-ledger`、`claude-mode-brainstorm`、`claude-mode-lean`。**证据：** 报告 5.10；[TUNING.md](../research/TUNING.md) 里的 T4（根 agent 探索 11 → 4 次调用，根 agent 输入 16.8k → 2.0k token，单次运行）。

<a id="windows-shell"></a>
### 3.16 Windows shell：Git Bash 和 PowerShell

[resolve.ts](../packages/shell/bash-local/src/resolve.ts) 里的 `candidateGitBashPaths` 依次在 `%ProgramFiles%`、`ProgramW6432`、`ProgramFiles(x86)` 和 `%LOCALAPPDATA%\Programs` 下找 `Git\bin\bash.exe`，再找 PATH 里 `Git\cmd` 或 `Git\bin` 下的条目；配置 `bashPath` 可以覆盖。在 win32 上，base bundle 以及 Standard、Claude、PTC 和 Cordis preset 挂载 `git-bash` 组（`isolate: {shell: true}`），在 `pwsh` 旁边加一个 Git Bash 的 `bash` 工具。如果只能解析到裸的 `bash`（WSL 或者什么都没有），[tool-bash](../packages/shell/tool-bash/src/index.ts) 就不注册。[bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) 在 `danger-full-access` 下不加限制地运行，否则在启动进程之前就抛出 `SANDBOX_UNAVAILABLE`，因为 MSYS2 在 Windows ACL 运行器下起不来。所以这个工具在 Windows 上存在，但只在完全访问下能用；工具描述会告诉模型其他情况下用 pwsh。`bash-local` 和 `pwsh-local` 设置 `PYTHONUTF8=1` 和 `PYTHONIOENCODING=utf-8`。只在 Windows PowerShell 5.1 上，[pwsh-local](../packages/shell/pwsh-local/src/index.ts) 里的 `ENCODING_PREAMBLE` 定义了一个 `Out-File` 函数：重定向（`>`、`>>`、`2>`）按名字查找 `Out-File`，所以每次重定向都写出不带 BOM 的 UTF-8，而不是 5.1 默认的 UTF-16LE；显式带 `-Encoding`、`-NoNewline`、`-NoClobber`、`-Force` 或 `-WhatIf` 的调用交给真正的 cmdlet，pwsh 7 跳过这个垫片（[TUNING.md](../research/TUNING.md) 里的 F1）。测试：`tool-bash/tests/windows.spec.ts`、`bash-sandbox/tests/acl.e2e.ts`、`bash-local/tests/executor.spec.ts`、`pwsh-local/tests/executor.spec.ts`。

<a id="safety-guards"></a>
### 3.17 密钥遮蔽和含糊删除防护

两者都是 [tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts) 的可选项，发布的 bundle 里关闭，在 [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) 里通过第二行 `safety-guards`（带 `projectSettingsFiles: []`）打开，这样 base 那一行的规则和设置保持不动。它们来自困难套件里的失败 F2 和 F3（[TUNING.md](../research/TUNING.md)）。

- **密钥遮蔽**（`secretMask`，[secrets.ts](../packages/guard/tool-permission-rules/src/secrets.ts)）。一个 `tools/post-execute` 监听器在 shell 输出和读取 dotenv 文件的结果里，把键匹配 `SECRET_KEY`（`TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|AUTH`）的 `KEY=VALUE` 行（`ASSIGNMENT`：不缩进，允许 read/grep 的前缀以及 `export`、`set` 或 `$env:`）的值换成 `<redacted: N chars>`。见过的值，以及会话目录里 dotenv 文件的值（`dotenvSecrets`），在任何工具的输出里再次出现时都会被遮蔽。一个 guard 拒绝参数里引用占位符的调用（`MASKED_SECRET_IN_ARGUMENTS`），这样编辑没法把占位符写到真实值上。只有用户能通过 `secretMask.reveal` 取消遮蔽某个键。不覆盖：没有 `KEY=VALUE` 行、也没有 dotenv 副本的 JSON 或 YAML 密钥，以及后台任务的输出。
- **含糊删除**（`confirmAmbiguousDeletes`，[ambiguous-delete.ts](../packages/guard/tool-permission-rules/src/ambiguous-delete.ts)）。一个 `agent/pre-step` 监听器把每条用户消息分成含糊的破坏性措辞（clean up、tidy、prune、get rid of、remove old/unused……）、点名了文件，或确认。只要最新一条消息是含糊的，一个 guard 就拒绝删除消息里没点名的文件的 shell 删除（`rm`、`del`、`Remove-Item`、`git rm`、`git clean`、`rmdir`、移进回收站）和 `*** Delete File:` patch，错误码 `AMBIGUOUS_DELETE_UNCONFIRMED`，并让模型列出候选、提问、停下。之后一条点名文件或确认的消息会解除它。因为它是 guard，在审批 `never` 下也有效。在解释器里做的删除看不到。

测试：`tool-permission-rules/tests/safety.spec.ts`。**证据：** 加上值遮蔽后 F2 重跑 1/1 有效；F3 重跑 4/4（[TUNING.md](../research/TUNING.md)）。

<a id="browser-tools"></a>
### 3.18 内置浏览器工具

[browser-tools](../packages/browser-use/browser-tools/README.zh.md) 在 browser-use 的 `browser-tools` 插槽里，基于 Playwright 注册十一个 `browser_*` 工具（navigate、click、type、key、scroll、screenshot、read_page、find、form_input、tabs、wait）。后端：`isolated`（`$DSH_HOME/browser` 下自己的 Chrome profile）或 `attach`（通过 CDP 连你的 Chrome，只操作 agent 自己打开的标签页）。规则在 [safety.ts](../packages/browser-use/browser-tools/src/safety.ts) 里：`fieldRefusal` 拒绝密码、一次性验证码、银行卡和银行账户字段；`needsConfirmation` 在点击标签含 submit、pay、buy、delete、send、confirm、checkout 之类的控件前询问；每个新站点和每次下载都通过 `ctx.approval` 询问。审批为 `never` 时只有 `danger-full-access` 会话能继续，其他会话被拒。页面文本带着不可信内容声明进入。web 应用和桌面端打开这些行；base 默认关闭，[browser.patch.yml](../research/uat/browser.patch.yml) 为 headless 打开。测试：`tests/safety.spec.ts`、`tests/browser.e2e.ts`。

<a id="startup-cache"></a>
### 3.19 启动路径缓存

[resolver.ts](../packages/boot/app-boot/src/profile-resolution/resolver.ts) 里的 `compileResolution` 在一次解析过程内缓存 `canonicalPath`（真实路径查找），`profile.ts` 每个锚点复用一个 `createRequire`。性能测试（`research/perf/README.md`）测得从冷启动到第一次模型请求快了约 0.7–0.85 秒，模型请求逐字节相同（由 `compare-requests.sh` 检查）。

<a id="benchmark-harness"></a>
## 4. 基准测试框架

<a id="runner"></a>
### 运行器和隔离

[run.mjs](../research/uat/run.mjs) 在全新的工作区里跑每个用例，并用脚本评分。

- **工作区根目录**在用户目录之外：`UAT_ROOT`，否则 Windows 上是 `C:/ed-uat`，其他系统是 `tmpdir()/ed-uat`，因为 Claude Code 会往上级目录找 `.claude/CLAUDE.md`。`workspace()` 创建 `ws-*`，写入用例文件，跑 `setup`，然后 `git init` 并提交一个 `fixture`。
- **清洗过的环境变量：** `cleanEnv` 去掉所有匹配 `/^(CLAUDE|ANTHROPIC)/i` 的变量。
- **dsh 条件**运行 `apps/cli/src/bin.ts headless --patch … --approval-policy never --json`，`DSH_HOME = <root>/dsh-home-<condition>-<worker>`，每个条件每个 worker 一个主目录，`--access full`（默认）或 workspace-write。
- **claude-code 条件**运行 Claude Code CLI（`CLAUDE_EXE`），参数 `-p --output-format stream-json`，`CLAUDE_CONFIG_DIR`、`HOME` 和 `USERPROFILE` 指向根目录下的一次性文件夹，`ANTHROPIC_BASE_URL` 指向本地服务器，所有模型变量设成同一个模型，关闭遥测。`fromClaudeStream` 把它的流映射成 headless 的事件形状（`TodoWrite`/`TaskCreate` → `todo_write`、用量字段）。指令文件按条件改名（对 Claude Code 是 `EVENDEEPER` → `CLAUDE`，对 `dsh` 是 `AGENTS`），给评分器时再改回来。
- **参数：** `--condition`、`--repo`（另一份检出，用于上游 `dsh` 条件）、`--reps`、`--jobs`（3，worker 共用一个队列）、`--only id,id`、`--out`、`--timeout`（600 秒，用例自己的 `timeoutMs` 优先）、`--access`。每条记录保存是否通过、备注、工具调用、用量、最终文本，原始流存在 `uat-runs/<condition>/` 下。

<a id="conditions"></a>
### 条件和 overlay

每个 dsh 条件先应用 [basalt.patch.yml](../research/uat/basalt.patch.yml)（本地 OpenAI 兼容提供方，196,608 上下文），然后是 `overlays` 映射里的 overlay：

| 条件 | basalt 之后的 overlay |
| --- | --- |
| `base`、`dsh` | 无 |
| `evendeeper` | evendeeper |
| `claude-mode` | evendeeper、claude-mode |
| `claude-mode-ledger`、`-brainstorm`、`-lean` | evendeeper、claude-mode、对应变体 |
| `papers` | evendeeper、papers |
| `review` | evendeeper、review |
| `sampling` | evendeeper、sampling |
| `repomap` | evendeeper、repomap |
| `claude-code` | 不是 dsh 运行 |

因为覆盖一行会替换整个 `config`，变体 overlay 会把它改动的那一行的每个键都重写一遍。未知的条件名不应用任何 overlay。

<a id="cases"></a>
### 用例结构和隐藏评分器

一个用例有 `id`、`behaviour`、`files`（路径到文本，二进制用 Buffer）、`prompt` 和 `verify({cwd, final, tools, git, read})`，返回 `{pass, notes}`；可选 `category`、`timeoutMs` 和 `setup(cwd)`（复杂套件从 `node_modules` 复制真实的包并注入 bug）。评分器只存在于 `research/uat` 里，在 agent 退出之后才运行。复杂套件和前沿套件的隐藏测试由 `hidden()` 写到工作区之外的临时文件夹，在那里运行，报告 `@@HIDDEN {passed,total}`，然后删除；差分对照从 `node_modules` 或原始源码读取，从不从工作区读取。Blender 套件用 `--background --factory-startup --disable-autoexec` 跑隐藏的 Python 检查。UI 套件用 Playwright Chromium 对着一个静态服务器测试：WCAG 对比度、溢出、可见性、空白截图检测和无闪烁主题检查，在固定的视口下进行。

<a id="suites"></a>
### 套件

| 套件 | 用例数 | 类型 |
| --- | ---: | --- |
| [cases.mjs](../research/uat/cases.mjs)（核心） | 15 | 行为对齐：根因修复、范围、记忆、诚实、恢复 |
| [bench-cases.mjs](../research/uat/bench-cases.mjs) | 12 | 仿公开基准的形状 |
| [hard-cases.mjs](../research/uat/hard-cases.mjs) | 18 | 长任务、Windows 引号、5 万行日志、密钥、歧义、图片 |
| [complex-cases.mjs](../research/uat/complex-cases.mjs) | 8 | 20–80 次工具调用、隐藏测试、调优时留出 |
| [frontier-cases.mjs](../research/uat/frontier-cases.mjs) | 6 | 按部分得分设计：SQL 引擎、正则 VM、解释器、Myers diff |
| [blender-cases.mjs](../research/uat/blender-cases.mjs) | 8 | Blender headless 场景，用隐藏的 Python 检查评分 |
| [uiux-cases.mjs](../research/uat/uiux-cases.mjs) | 8 | UI 和 UX，用 Playwright 评分 |
| [breadth-cases.mjs](../research/uat/breadth-cases.mjs) | 12 | SQL、音频、PDF、日志、数值计算、HTTP API、Java、安全、CV、ffmpeg、git |

<a id="statistics"></a>
### 统计

[report.mjs](../research/uat/report.mjs)：

- **Wilson 区间**（`wilson`，z = 1.96）：中心 `(p + z²/2n)/(1 + z²/n)`，半宽 `z·sqrt(p(1−p)/n + z²/4n²)/(1 + z²/n)`。
- **按用例 bootstrap**，恰好两份报告时进行：有放回地重抽用例 id，保留每个用例的全部运行，用带种子的 LCG（种子 7）重抽 5,000 次，取通过率差值的 2.5/97.5 百分位区间。
- **部分得分**（`credit`）：取记录备注里的第一个 `p/t`（比如 `hidden 27/31`），否则按通过/失败。
- **每个解出任务的 token**（`tokensPerSolved`）：所有运行的新输入 + 输出 token 总和除以通过的运行数；DSH 和 Claude Code 两边都不计缓存读取。
- 每个条件：运行数、带区间的通过率、平均得分、每个解出任务的 token、中位秒数、工具调用数和输出 token、超时次数、平均步数。

上游 DSH 从一份单独的原始检出运行，通过 `--repo` 传入；运行器在输出里记录那份检出的版本和是否有未提交改动。

<a id="soak"></a>
### 浸泡测试框架

[soak.mjs](../research/soak/soak.mjs) 通过 [fault-proxy.mjs](../research/soak/fault-proxy.mjs) 跑一个长的 headless 任务（10 个模块，隐藏测试）。故障类型：`refuse`（关闭监听 N 秒）、`503`、`drop`（流过 1,500 字节后切断）、`kill` 和 `killshell`（杀掉整个进程树，后者在 shell 调用中途杀）。计划格式是 `<fault>:<seconds>@<toolCalls>`（默认 `refuse:30@3,503:180@8,drop:20@13,killshell@14`）。杀进程之后用 `--session-id` 恢复。它解码会话日志，检查每个调用 id 是否有重复的工具结果、有副作用的调用是否重复、被中断的结果、丢失或倒退的 todo 事项和重试次数；成功要求 `node --test` 通过且测试文件夹没被改动。每 5 秒采样一次内存和 CPU（Windows）。结果：[浸泡测试 README](../research/soak/README.zh.md)。

<a id="other-benchmarks"></a>
### 其他基准脚本

- [continuation.md](../research/benchmarks/continuation.md)：用脚本模型测试继续执行关与开，覆盖 7 种提前停下的脚本。
- [browser-matrix.mjs](../research/benchmarks/browser-matrix.mjs)：在 390 和 1440 px 下对预览检查器注入保存表单故障，用一个独立的 Playwright 判定器对照。
- [dispatch.mjs](../research/benchmarks/dispatch.mjs)：把每个录下来的工具目录分别用上游和 fork 的工具排序重放一遍，统计顺序变化和被挤掉的缓存前缀。

<a id="porting"></a>
## 5. 移植与合并

**把一个机制移植到别的 harness。** 上面每个机制都需要四种钩子形状之一：能加消息的请求前钩子（提醒、路由、停滞）、能拒绝的工具前钩子（权限规则、先读后改、恢复、预算）、能看到结果的工具后钩子（停止闸门跟踪、打转、遮蔽），以及能逼它再走一步的停止钩子（继续执行、停止闸门）。[CHANGES-FROM-DSH.zh.md](CHANGES-FROM-DSH.zh.md#porting-the-changes-to-other-harnesses) 为每项改动区分了与 harness 无关的想法和 DSH 的具体接线，并列出 OpenCode、Aider、Codex CLI、Cline、Roo Code、OpenHands 和 Goose 里对应的钩子点。如果一个 harness 只提供 `PreToolUse`/`Stop` 钩子命令，就把状态存在按会话 id 命名的文件里。

**合并新的 DSH 版本。** EvenDeeper 的大部分代码在新包、新 preset 和研究 overlay 里，能干净地合并。可能冲突的是被就地修改过的上游文件：bundle 和 preset、紧挨 loop 的插件（tool-todo、subagent、compaction-basic、repeat-tool-reminder、fs-observation-policy、agent-instructions）、模型适配器、钩子、应用和客户端 UI。[CHANGES-FROM-DSH.zh.md](CHANGES-FROM-DSH.zh.md#updating-to-a-new-deepseek-harness-release) 里有针对 fork 基点列出这些文件的命令、带 rerere 的合并流程、冲突处理建议（把 EvenDeeper 的行重新加进上游 preset；如果 `agent/turn-stopping` 或 `tools/pre-execute` 这类扩展点变了，改插件，不改 loop），以及检查项和 UAT 重跑清单。

<a id="inspired"></a>
## 6. 从别处借来的功能

每行写明来源、原版做什么、EvenDeeper 改成了什么以及为什么、代码在哪。完整致谢：[research/INFLUENCES.md](../research/INFLUENCES.md)。除非行里另有说明，状态都是已提交。

| 来源 | 原版 | EvenDeeper 的版本，以及为什么 | 位置 |
| --- | --- | --- | --- |
| Claude Code | TodoWrite，加上列表做完前一直做的习惯 | 在第一次模型调用之前做词法计划提醒，因为小模型在第 1 步就把所有文件写完了，任何提醒都来不及；继续执行会数停滞次数，在第 5 次没有进展的停止时以阻塞报告结束，而不是无限循环 | [3.1](#todo-continuation-stop-gate)、[tool-todo](../packages/todo/tool-todo/src/index.ts) |
| Claude Code | Edit/Write 拒绝没读过的文件 | 按会话的 stat 版本戳，patch 也适用；结果里说明文件状态是最新的，模型就不再重读 | [3.2](#read-before-edit)、[fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts) |
| Claude Code | `permissions.allow/ask/deny` 规则 | 同样的语法，加上复合 shell 命令拆分、不安全结构筛查，以及只用于 deny 和 ask 的 git/rm 归一化；审批关闭时 ask 变成“报告并停下” | [3.3](#permission-rules)、[tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts) |
| Claude Code | 设置分层和文件夹信任 | 信任只从用户文件读取，所以不受信任的仓库可以加 deny 和 ask 规则，但不能加 allow 规则或钩子 | [3.3](#permission-rules)、[settings.ts](../packages/guard/tool-permission-rules/src/settings.ts) |
| Claude Code | `settings.json` 钩子 | 同一份钩子配置在 DSH 事件上运行，payload 里用 Claude 工具名 | [3.4](#hooks)、[hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts) |
| Claude Code | 带 `enabledMcpjsonServers` 的 `.mcp.json` | 审批键只从用户文件读取；web 和桌面端按会话的项目根目录解析服务器 | [3.11](#mcp)、[claude-servers.ts](../packages/mcp/mcp-manager/src/claude-servers.ts) |
| Claude Code | subagent 轮次上限、`claude -p --max-turns` | 子 agent 15 步上限，以及 headless 的步数、token 和时间预算，结束时给出 Done/Remaining/Findings 报告并以 1 退出 | [3.6](#subagent-step-budget)、[3.9](#headless-budgets) |
| Claude Code | 带 explore/plan 类型和 `.claude/agents` 的 Agent 工具 | 只读由 guard 白名单强制执行而不是靠提示词；协调者在没有证据时拒绝“完成” | [3.15](#claude-mode)、[claude-mode](../packages/preset/claude-mode/src/coordinator.ts) |
| Claude Code | `CLAUDE.md`、`CLAUDE.local.md`、嵌套文件 | 在 `AGENTS.md`/`CLAUDE.md` 旁边加上 `EVENDEEPER.md` 和 `.local.md`；read、write、edit 或 grep 碰到某个文件夹时加载那里的子目录文件 | [3.12](#instructions)、[agent-instructions](../packages/context/agent-instructions/src/index.ts) |
| Claude Code | Grep 工具参数 | `output_mode`、`-i`、`-A/-B/-C`、`multiline`、`type`、`head_limit`、`offset` | [CHANGES](CHANGES-FROM-DSH.zh.md)、[grep.ts](../packages/fs/tool-fs-search/src/grep.ts) |
| Claude Code | Windows 上的 Git Bash | 在 `pwsh` 旁边加一个 Git Bash `bash` 工具，在 Windows 沙箱下直接失败，因为 MSYS2 在那里起不来 | [3.16](#windows-shell)、[bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) |
| Claude Code | 32k 输出上限 | 同样的默认值，外加可选的从服务器探测真实窗口，因为配置的窗口只是猜的 | [3.8](#output-budget)、[llm-pi-ai](../packages/llm/llm-pi-ai/src/config.ts) |
| Claude Code 桌面端 | 任务卡片、界面措辞、橙色点缀 | 任务卡片和 8 种语言的 Claude Code 措辞；橙色点缀进行中 | [UI-WORDING.md](../research/UI-WORDING.md) |
| Claude in Chrome | 带按站点授权的浏览器工具 | 独立的 Chrome profile 或 CDP 连接，按站点和下载审批，不可撤销的点击要确认，拒绝密钥字段 | [3.18](#browser-tools)、[browser-tools](../packages/browser-use/browser-tools/src/safety.ts) |
| Codex 和 ChatGPT | 扇出式网页研究，带引用的回答 | 每个查询走遍每个已配置的提供方，按一致程度排序，并行读 12 页，8k 字符以内的 BM25 段落，编号引用和站点标签 | [3.13](#web)、[research.ts](../packages/web/tool-web/src/research.ts) |
| MCP fetch、Brave、Tavily 服务器 | 分页 fetch、robots.txt、带 key 的搜索 | 在 socket 连接内部解析 DNS 的 SSRF 防护，带深度保护的正文提取，不需要 DeepSeek key 的 SearXNG/Brave/Tavily | [3.13](#web)、[netguard.ts](../packages/web/web-fetch-http/src/netguard.ts) |
| Hermes Agent | 保留任务的压缩器、结构化摘要、旧工具输出换存根 | 每次压缩都解析回来的 manifest 块，更新上一份的 9 标题摘要，保留调用 id 的落盘存根（开关） | [3.7](#compaction)、[manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts) |
| Hermes Agent、AHE（[2604.25850](https://arxiv.org/abs/2604.25850)）、[2611.22299](https://arxiv.org/html/2611.22299v1) | 停止时验证，每次停止一个检查 | 检查改动意图、解析错误和最后一次测试命令的停止闸门，每次停止合成一条通知（开关） | [3.1](#todo-continuation-stop-gate)、[stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts) |
| Self-Harness（[2606.09498](https://arxiv.org/html/2606.09498v1)） | 恢复规则和停滞信号 | 拒绝刚失败的同一条命令，直到有文件改动或别的命令通过；空转 8 步后提醒一次（开关） | [3.5](#loop-control)、[progress.ts](../packages/guard/repeat-tool-reminder/src/progress.ts) |
| GVS5H（[2608.26480](https://arxiv.org/abs/2608.26480)） | 管理者加上下文全新的 worker，通过 plan/notes 账本沟通 | 账本文件、无进展防护、轮次预算、验证者和收尾者，都是 Claude mode 的开关 | [3.15](#claude-mode)、[coordinator.ts](../packages/preset/claude-mode/src/coordinator.ts) |
| Scaffold Effect（[2607.22585](https://arxiv.org/abs/2607.22585)） | 报告每个解出任务的 token | `tokensPerSolved`，用新输入 + 输出计算，两边都不计缓存读取 | [统计](#statistics)、[report.mjs](../research/uat/report.mjs) |
| Aider | 排过序的仓库地图 | 对 import 和独特名字做简单的引用计数，用正则提取符号，不加新依赖，截到 4,000 字符（开关） | [3.14](#repo-map)、[map.ts](../packages/context/repo-map/src/map.ts) |

<a id="from-scratch"></a>
## 7. 从零做的功能

这些没有外部参照；每一项都来自取证、基准或浸泡测试里的某个失败。

| 功能 | 做什么 | 状态 | 位置 |
| --- | --- | --- | --- |
| 打转检测和升级 | 抓编辑/回退循环和编辑后反复出现的同一个失败；先提醒，再“说你卡住了”，再拒绝工具 | 已提交，开启 | [3.5](#loop-control)、[thrash.ts](../packages/guard/repeat-tool-reminder/src/thrash.ts) |
| 宕机预算重试 | 遇到宕机错误继续重试 30 分钟，退避最多 3 分钟，遵守 `Retry-After` | 已提交，开启 | [3.10](#outage-retry)、[llm-retry](../packages/llm/llm-retry/src/index.ts) |
| 浸泡测试框架 | 注入故障的代理（拒绝连接、503、切断流、杀进程），加上恢复和重复调用检查 | 已提交 | [浸泡测试](#soak)、[soak.mjs](../research/soak/soak.mjs) |
| 停止闸门复查 | 每个够大的改动轮次做一次需求复查（T1） | 已提交，开关 | [3.1](#todo-continuation-stop-gate)、[stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts) |
| 密钥遮蔽 | 在工具输出里遮蔽 `KEY=VALUE` 密钥和见过的值，拒绝把占位符写回去（F2） | 已提交，开关 | [3.17](#safety-guards)、[secrets.ts](../packages/guard/tool-permission-rules/src/secrets.ts) |
| 含糊删除防护 | 措辞含糊时拒绝删除用户没点名的文件（F3） | 已提交，开关 | [3.17](#safety-guards)、[ambiguous-delete.ts](../packages/guard/tool-permission-rules/src/ambiguous-delete.ts) |
| PowerShell 5.1 UTF-8 重定向 | 一个 `Out-File` 垫片，让 `>` 写出不带 BOM 的 UTF-8（F1） | 已提交，开启 | [3.16](#windows-shell)、[pwsh-local](../packages/shell/pwsh-local/src/index.ts) |
| Git Bash 沙箱闸门 | 在 Windows ACL 运行器下，Git Bash 调用在启动进程前就以 `SANDBOX_UNAVAILABLE` 失败 | 已提交，开启 | [3.16](#windows-shell)、[bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) |
| 换模型时的压缩 | 旧路由没了时由目标模型做摘要 | 已提交，开启 | [3.7](#compaction)、[compaction-basic](../packages/compaction/compaction-basic/src/index.ts) |
| Claude mode 路由和精简开关 | 打分式词法路由（answer、direct、coordinate），以及探索、任务说明、升级和报告的限制（T4） | 已提交；路由在 Claude preset 里，精简开关关闭 | [3.15](#claude-mode)、[lean.ts](../packages/preset/claude-mode/src/lean.ts) |
| 基准测试框架 | 隔离的运行器、每个条件一个 overlay、隐藏评分器、部分得分、Wilson 区间和按用例 bootstrap | 已提交 | [4](#benchmark-harness)、[run.mjs](../research/uat/run.mjs) |
| 前沿、Blender、UI/UX 和广度套件 | 6 个部分得分任务、8 个 Blender 场景、8 个 Playwright 评分的 UI 任务、12 个广度任务 | 已提交 | [套件](#suites) |
| 启动路径缓存 | 一次解析过程内的真实路径缓存，冷启动快约 0.7 秒 | 已提交 | [3.19](#startup-cache)、[resolver.ts](../packages/boot/app-boot/src/profile-resolution/resolver.ts) |
| 进度追踪构建器 | 用手工维护的任务和实时基准日志生成进度视图 | 进行中（未跟踪） | `research/tracker/build.mjs` |
