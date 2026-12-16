---
description: "在 agent 运行期间使用你现有的 Claude Code hooks.json 或 settings 钩子配置——阻塞提示词与工具、附加上下文或强制继续——供本桥接的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-hooks-claude-code

[English](README.md) | 中文

## 概述

`dsh-hooks-claude-code` 在 agent（智能体）运行期间执行你现有 Claude Code `hooks.json` 或 settings 文件中的 command 钩子，无需重写。受支持的钩子会在会话、提示词、工具、停止或 subagent 到达对应时刻时运行。它们可以带模型可见的原因阻塞提示词或工具调用、添加对话上下文，或强制模型再执行一个轮次。需要在 harness 中复用 Claude Code command 钩子时选择本包；没有 Claude Code 对应物的行为应使用原生插件。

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

每个钩子事件开始时，钩子进程及其载荷中的 `cwd` 均使用 Session 的当前工作目录。未配置 `projectDir` 时，`CLAUDE_PROJECT_DIR` 同样使用该目录。`SubagentStop` 在子智能体释放后读取其最终已提交的目录；它不能恢复缺失目录或修改该 Session，停止钩子失败时会发出警告。

挂载本包并把 `configPath` 指向你的钩子配置，你已有的钩子就会在 agent 运行中的对应时刻开始触发。在第一个钩子生效之前无需其他设置。

### 默认用户 settings 文件

每个基于 base 的 profile（`web`、`headless`、`sdk` 与 `acp`）都已挂载本桥接，`configPath` 设为 `$DSH_HOME/settings.json`（未设置 `DSH_HOME` 时为 `~/.dsh/settings.json`）。把你在 `~/.claude/settings.json` 中会写的同一个 `hooks` key 放到这里；该文件变更后会重新读取，文件不存在即表示没有钩子，也不会发出警告。这些 profile 还会把 Claude Code 的用户根目录（`~/.claude`，设置了 `$CLAUDE_CONFIG_DIR` 时为该目录；`DSH_CLAUDE_USER_CONFIG=0` 时关闭）作为 `claudeHome` 传入，因此 `<claudeHome>/settings.json` 中的钩子作为受信任的用户层在 `configPath` 钩子之前运行，无需 `trustedProjects` 条目。桥接还会读取 agent 项目设置文件中的 `hooks`：项目根目录下的 `.claude/settings.json`、`.evendeeper/settings.json`、`.claude/settings.local.json` 与 `.evendeeper/settings.local.json`；项目根目录是 Session 目录最近的含 `.git` 的祖先目录，不在仓库中时为该目录本身。钩子跨文件串联，用户文件在前。项目钩子是来自 agent 所在仓库的命令，因此只在用户文件顶层 `trustedProjects` 列出项目根目录时运行；根目录按真实路径比较，在 Windows 上不区分大小写。未受信任且含项目钩子的根目录会记录一次警告，列出这些文件和需要添加的条目，例如 `"trustedProjects": ["/home/me/src/app"]`。项目文件中的 `trustedProjects` 列表会被忽略。设置 `projectSettingsFiles: []` 可关闭项目钩子。下例以模型可见的原因拒绝 `write` 工具：

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "write", "hooks": [{ "type": "command", "command": "node /path/to/deny-write.mjs" }] }
    ]
  }
}
```

该钩子在 stdout 输出 `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`。工具 matcher 同时接受两种名称：字面量或正则 matcher 只要匹配 EvenDeeper 工具名或其某个 Claude Code 名称即选中该工具，因此现有 `~/.claude/settings.json` 中的 matcher 无需修改即可使用。别名为 `Bash` → `bash`/`pwsh`、`PowerShell` → `pwsh`、`Write` → `write`、`Edit`/`MultiEdit` → `edit`/`apply_patch`（`Edit` 另含 `str_replace_editor`）、`Read` → `read`/`read_image`、`Grep` → `grep`、`Glob` → `glob`、`WebFetch` → `web_fetch`、`WebSearch` → `web_search`/`web_research`、`TodoWrite` → `todo_write`、`Skill` → `skill`、`Agent`/`Task` → `agent`/`subagent`/`subagent_fork`、`AskUserQuestion` → `ask_user_question`、`ExitPlanMode` → `exit_plan_mode`、`TaskStop`/`KillShell` → `job_kill`、`TaskOutput`/`BashOutput` → `job_output`、`SendMessage` → `send_message`、`ListAgents` → `list_agents`、`ListMcpResourcesTool` → `list_mcp_resources`，以及 `ReadMcpResourceTool` → `read_mcp_resource`。stdin 载荷中，`tool_name` 在存在 Claude Code 名称时为第一个 Claude Code 名称（否则为 EvenDeeper 名称），`dsh_tool_name` 始终为 EvenDeeper 名称，`tool_input` 保留 EvenDeeper 的参数字段。要使用其他文件，请在 profile patch 中覆盖 `hooks-claude-code` 行的 `configPath`。

### 何时选择

当你持有 Claude Code `hooks.json`（或 `hooks` key 存放配置的 settings 文件）、且其中的 command 钩子需要把关提示词、工具与轮次时，使用它。没有 Claude Code 对应物的行为请跳过它：原生插件拥有完整的 harness API，而本桥接只运行参考工具的 command hook 子集。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-hooks-claude-code'
  config:
    configPath: ./.claude/hooks.json
    pluginRoot: ./.claude/plugins/my-plugin
    projectDir: .
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `configPath` | 必填 | `hooks.json` 或 `hooks` key 存放配置的 settings 文件路径 |
| `projectSettingsFiles` | `.claude/` 与 `.evendeeper/` 下的 `settings.json` 与 `settings.local.json` | 相对项目根目录的项目设置文件，`configPath` 文件的 `trustedProjects` 列出该根目录时，其钩子在 `configPath` 钩子之后运行；`[]` 表示关闭 |
| `pluginRoot` | — | 替换命令字符串中的 `${CLAUDE_PLUGIN_ROOT}` |
| `projectDir` | 会话工作区 | 替换 `${CLAUDE_PROJECT_DIR}` 并设置 `CLAUDE_PROJECT_DIR` 环境变量 |
| `defaultTimeoutMs` | `600,000` | hook 未设置时的每 hook 超时（即 Claude Code 默认值） |
| `stderrSummaryMaxChars` | `500` | 持久化 `hook/result` stderr 摘要的字符上限 |
| `claudeHome` | — | Claude Code 用户根目录，其 `settings.json` 中的钩子在 `configPath` 钩子之前运行，无需 `trustedProjects` 条目 |
| `maxStopContinuations` | `5` | Stop 钩子可连续强制的 continuation 次数，超过后轮次结束并发出警告；用户提示词会重置计数 |
| `bashPath` | Git for Windows 的 `bash.exe` | 共享 shell 为 PowerShell（Windows）时运行钩子所用的 bash |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-hooks-claude-code)是每个受支持字段的穷尽式真源。

### 你的钩子能做什么

| 你的钩子 | 运行时机 | 能做什么 |
|---|---|---|
| `SessionStart` | 顶层会话开始时（不含 subagent） | 附加该会话中模型可见的上下文；纯 stdout 也算作上下文 |
| `SessionEnd` | 顶层 agent 被释放时（`reason` 为 `other`） | 只观测 |
| `UserPromptSubmit` | 顶层 agent 收到提示词时 | 阻塞提示词，或附加上下文；纯 stdout 也算作上下文 |
| `PreToolUse` | 工具运行前 | 阻塞工具，或在运行前请求批准 |
| `PostToolUse` | 工具成功后 | 带反馈阻塞结果，或附加上下文 |
| `PostToolUseFailure` | 工具返回错误结果后（payload 带 `error`） | 带反馈阻塞结果，或附加上下文 |
| `Notification` | 顶层 agent 请求工具批准时（`notification_type` 为 `permission_prompt`） | 只观测 |
| `PreCompact` | 顶层会话开始压缩时（`trigger` 为 `auto` 或 `manual`） | 只观测 |
| `Stop` | 顶层运行即将停止时 | 带原因强制再执行一步，最多连续 `maxStopContinuations` 次；第一次之后 payload 带 `stop_hook_active: true` |
| `SubagentStart` | subagent 启动时 | 向仍在运行的 subagent 附加上下文（仅限同进程） |
| `SubagentStop` | subagent 结束时 | 只观测——不能阻塞或添加上下文 |

任何钩子都可返回 `{"continue": false}`：在 `PreToolUse` 上它拒绝该调用并以原因 `{kind: 'hook'}` 中止轮次，在 `PostToolUse` 与 `PostToolUseFailure` 上它结束轮次，在 `UserPromptSubmit` 上它拒绝提示词。`systemMessage` 作为警告（`<Event> hook: <text>`）展示给用户，不发送给模型。其他 Claude Code 事件上的钩子会被跳过，每个文件警告一次（`skipping hooks on unsupported event X`）。

### 钩子如何运行与失败

- 钩子在 agent 的 Session 当前目录中运行；`pwd`、载荷中的 `cwd` 与相对路径保持一致。
- 命令字符串中的 `${CLAUDE_PLUGIN_ROOT}` 与 `${CLAUDE_PROJECT_DIR}` 会按你的配置替换，且每个钩子进程都会设置 `CLAUDE_PROJECT_DIR`。
- `configPath` 文件应用于所有 agent，相对 `configPath` 从启动进程的目录解析。项目设置文件从每个 agent 的 Session 目录解析。每个文件在首次使用时读取，修改时间或大小变化时重新读取。
- 同一事件上的钩子按配置顺序逐个运行。
- 配置文件不存在时不添加钩子；`configPath` 文件不存在时只记录 debug 级日志。如果已有文件无法读取或解析，桥接会记录警告且不运行该文件中的钩子——agent 仍会启动。
- 命令通过 profile 的 shell 执行器运行。该 shell 为 PowerShell（Windows）时，每个钩子与 Claude Code 一样通过临时脚本在 Git Bash 中运行；带 `"shell": "powershell"` 的钩子、找不到 bash 时的任何钩子，以及受沙箱限制的任何钩子（Git Bash 无法在 Windows 沙箱内启动），在 PowerShell 中运行。钩子按所属 Session 的沙箱策略运行，因此完全访问 Session 的钩子不受限制。两种方式都保留钩子的退出码，因此退出码 2 仍会阻塞。
- 以 0 或 2 以外的退出码退出、超时（`timed out after Ns`）、被终止或无法启动的钩子属于非阻塞错误：警告会列出命令、状态与 stderr，事件继续进行。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释桥接背后的设计决策，并指出实现它们的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### Hook 点映射

每个受支持事件都面向一个 harness 扩展点：`SessionStart` 在首个轮次前通过需等待的 `agent/created` 初始化加入上下文，`UserPromptSubmit` 与 `PreToolUse` 是能拒绝传入动作的 waterfall（瀑布式事件）（`agent/pre-step`、`tools/pre-execute`），`PostToolUse` 是能带反馈阻塞或向下游决策添加上下文的 waterfall（`tools/post-execute`），`PostToolUseFailure` 在同一扩展点处理错误结果，`Stop` 是串行监听器，其阻塞结果通过 `steer()` 强制再执行一步（`agent/turn-stopping`），并按 agent 统计强制 continuation 次数。`SessionEnd` 观测 `agent/disposed`，`PreCompact` 与 `Notification` 观测 `compaction/start` 与 `approval/asked` Session 事件。两个 subagent 事件面向 child 生命周期发射（`subagent/start`、`subagent/end`）：start 向仍在运行的同进程 child 注入上下文，stop 只观测。`continue: false` 以原因 `{kind: 'hook'}` 取消 agent 的轮次。仅提供上下文的 hook 总是先通过 `next()` 委托，再把带来源的消息折叠进下游决策，因此后续监听器仍可拒绝或改写；阻塞决策映射为 `deny`（`PreToolUse` 为 `ask`）。逐事件接线位于 [`src/index.ts`](src/index.ts)。

### 载荷与环境

桥接从 `session_id`、`transcript_path`、`cwd`、`permission_mode` 与 `hook_event_name` 的基础字段加逐事件字段构建每个事件的 stdin payload。JSONL 后端以未压缩方式（`compression: none`）存储时，`transcript_path` 是 Session 的 JSONL 日志路径；对默认 Zstandard 压缩日志（hook 脚本无法读取）、其他后端以及日志尚不存在时，它为 `''`。`permission_mode` 在计划模式下为 `plan`，在关闭审批且沙箱为 `danger-full-access` 时为 `bypassPermissions`，其他情况为 `default`。省略 `projectDir` 时，`CLAUDE_PROJECT_DIR` 按次默认到会话工作区，与钩子运行的目录一致；`${CLAUDE_PLUGIN_ROOT}` 与 `${CLAUDE_PROJECT_DIR}` 替换在配置解析时进行。

### Matcher subject 与串行执行

matcher subject 是工具名称或其在 [`src/config.ts`](src/config.ts) 中 `claudeToolAliases` 给出的任一 Claude Code 别名（`PreToolUse`／`PostToolUse`）、会话源（`SessionStart`），或常量 `agent_type` `general-purpose`（`SubagentStart`／`SubagentStop`——subagent seam 不携带每 kind 标签）；`UserPromptSubmit` 与 `Stop` 忽略 matcher。匹配 hook 按配置顺序串行运行，这使每个 hook 的 `hook/invoked`／`hook/result` 对在日志中相邻，且最严格折叠与顺序无关（`deny > ask > allow`）。

### 脱离运行与释放

只观测的点（`SessionStart`、`SessionEnd`、`PreCompact`、`Notification`、`SubagentStart`、`SubagentStop`）以脱离方式运行——没有扩展点等待它们。每条运行链都会被跟踪，对桥接执行 dispose（资源释放）时会中止仍在运行的 hook 进程，并在 dispose 完成前排空 continuation（`createDetachedRuns`，位于 `dsh-hook-protocol`）。

### 设计理念

- **兼容适配器，而非强力工具。** 桥接的存在意义是运行现有 Claude Code 配置中显式受支持的 command hook 子集；定制行为应放在同一批扩展点上的原生插件中。
- **添加上下文不是否决。** 仅提供上下文的 hook 会先通过 `next()` 委托，再把其消息折叠进下游 enter 决策，因此后续 `agent/pre-step` 或 `tools/post-execute` 监听器仍可拒绝或改写。
- **每个失败点都受控。** 配置读取／解析失败与无效 matcher 不注册任何内容；抛异常的脱离注入会被捕获并记录，而不是破坏会话启动或循环。
- **dispose 必须达到完全停稳。** 脱离运行会被跟踪并在释放时排空，因此不会有 hook 进程或迟到回调超出 fiber 存活。
- **串行而非并发。** 匹配 hook 按配置顺序串行运行：每个 `hook/invoked`／`hook/result` 对在日志中保持相邻，且决策折叠与顺序无关，因此结果与参考引擎的并发启动一致，代价是串行化的延迟。

[hook-bridges Agent Note](../../../.agents/notes/archived/feature/2026-06-30-hook-bridges.md) 记录了桥接设计与延期缺口；[hook-protocol-lib Agent Note](../../../.agents/notes/archived/feature/2026-06-30-hook-protocol-lib.md) 记录了共享与逐方言的划分。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置校验、监听器注册、逐事件 payload、决策映射 |
| [`src/config.ts`](src/config.ts) | Claude Code 配置解析：受支持事件、matcher 校验、命令替换 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从共享协议进入桥接设计，以及桥接所面向的扩展点。

- [hooks 组地图](../README.zh.md)——同级组页面及其包表。
- [hook 协议库](../hook-protocol/README.zh.md)——本桥接应用的共享钩子规则。
- [钩子桥接 Agent Note](../../../.agents/notes/archived/feature/2026-06-30-hook-bridges.md)——桥接设计、决策映射与延期缺口。
- [拦截扩展点 参考](../../../docs/tool-execution-pipeline.zh.md)——桥接所映射的类型化 Decision 接口面。
- [生成的配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-hooks-claude-code)——每个受支持配置字段及其源声明。

-----

<a id="model-experience"></a>
## 模型体验

### Hook 提供的上下文

#### 模型看到什么

`SessionStart`、已接受提示词、工具后与实时同进程 subagent-start hook 可以添加带源归因的上下文消息；阻塞 `Stop` hook 将原因添加为下一步 steering（中途引导）。远程 child 注入没有本地目标。

#### Token 影响

hook 不返回上下文时没有成本。Hook 文本取决于数据，会被记录，并在后续会话请求中重发，直到压缩（compaction）。

#### KV Cache 影响

仅追加；新可见内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 已阻塞提示词或工具结果

#### 模型看到什么

提供方提供的原因逐字传递。缺失原因时，已拒绝工具变为 `Error: blocked by PreToolUse hook`，已阻塞工具后反馈精确为 `blocked by PostToolUse hook`，阻塞 stop 则精确添加 steering `continue: blocked by Stop hook`；已阻塞提示词不会产生任何模型可见消息，而是以 `blocked` 结束该轮次。已拒绝的工具调用在 `tool/result` 上记录 `HookError` 与 `HOOK_DENIED`，已阻塞的工具后结果记录 `HookError` 与 `HOOK_BLOCKED`。`systemMessage` 与 `updatedInput` 会被记录或警告，但在此实现中对模型不可见。

#### Token 影响

阻塞提示词不会产生该提示词对应的模型请求 token；拒绝或反馈会添加保留的回退或提供方文本；强制 continuation 需要另一个完整请求。

#### KV Cache 影响

已阻塞提示词不发送请求，不会导致失效。拒绝、反馈与强制 continuation 上下文会追加在可复用前缀之后，不改写前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制描述你的 Claude Code 钩子目前还无法通过本桥接做到的事情，以及行为与参考工具的差异。它们是当前包约束，而非任务积压。

- **不支持的 hook 事件（Claude Code 当前 30 项中的 19 项）**——`Setup`、`InstructionsLoaded`、`UserPromptExpansion`、`MessageDisplay`、`PermissionRequest`、`PostToolBatch`、`PermissionDenied`、`TaskCreated`、`TaskCompleted`、`StopFailure`、`TeammateIdle`、`ConfigChange`、`CwdChanged`、`FileChanged`、`WorktreeCreate`、`WorktreeRemove`、`PostCompact`、`Elicitation` 与 `ElicitationResult`。这些事件的配置每个文件警告一次，并在配置组解析前被丢弃，因此不支持的事件既不会使配置失效，也不会注册 hook。比较基线是 Claude Code [官方 hook 事件参考](https://code.claude.com/docs/en/hooks#hook-events)。
- **`SessionStart` 只支持部分功能**——会消费 JSON `additionalContext` 与纯 stdout 上下文，但不支持 `initialUserMessage`、`sessionTitle`、`watchPaths`、`reloadSkills` 与 `CLAUDE_ENV_FILE`。hook 脱离运行，因此上下文可能错过第一个请求，payload 会省略 `model`、`agent_type` 与 `session_title` 等可选字段。
- **`UserPromptSubmit` 只支持部分功能**——支持阻塞与 JSON 或纯 stdout 上下文，但不支持 `sessionTitle` 与 `suppressOriginalPrompt`。除非被覆盖，否则桥接还会使用自身 600 秒默认值，而非 Claude Code 的事件特定 30 秒 command 超时。
- **`PreToolUse` 只支持部分功能**——`deny` 与 `ask` 决策可用；`allow` 不会预审批，`defer` 不受支持，`additionalContext` 会被忽略，`updatedInput` 会被记录 + 警告但不应用（见 [pre-tool-input-rewrite Agent Note](../../../.agents/notes/proposed/feature/2026-06-30-pre-tool-input-rewrite.zh.md)）。
- **`PostToolUse` 与 `PostToolUseFailure` 只支持部分功能**——支持阻塞反馈与 JSON `additionalContext`，但不支持 `updatedToolOutput` 与 `updatedMCPToolOutput`，`tool_response` 会展平为文本。
- **`SubagentStart` 与 `SubagentStop` 只支持部分功能**——两者均报告常量 `agent_type` `general-purpose`，并在 Claude Code 报告父会话的位置使用 child 会话 id。Start 上下文是尽力而为，且只能到达仍在运行的同进程 child；stop 只观测，无法阻塞 subagent 或向其提供上下文。Stop 省略 `agent_transcript_path`、`last_assistant_message`、`background_tasks` 与 `session_crons`，并始终报告 `stop_hook_active: false`。
- **`Stop` 只支持部分功能**——阻塞会强制另一个模型轮次，最多 `maxStopContinuations` 次，但会省略 `last_assistant_message`、`background_tasks` 与 `session_crons`。
- **`SessionEnd`、`PreCompact` 与 `Notification` 只支持部分功能**——三者均只观测且脱离运行。`SessionEnd` 始终报告 `reason: 'other'`；`PreCompact` 不能阻塞压缩，并发送空的 `custom_instructions`；`Notification` 只在工具批准提示时触发。
- **通用 payload 与输出字段只支持部分功能**——已映射事件会省略 Claude Code 原本会提供的 `prompt_id` 与 `effort`，且除非 Session 日志以未压缩 JSONL 存储，否则 `transcript_path` 为 `''`。`suppressOutput` 与 `terminalSequence` 不会被应用，`stopReason` 只出现在警告与轮次的取消原因中。
- **Handler 与配置只支持部分功能**——只运行 shell 形态 command handler，`shell` 只在 Windows 上选择 Git Bash 或 PowerShell。会跳过 `http`、`mcp_tool`、`prompt` 与 `agent` handler；`args`、`async`、`asyncRewake`、`if`、`once` 与 `statusMessage` 等 command handler 选项不会被遵循。匹配 handler 串行运行且不去重，而 Claude Code 会并行运行并对相同 handler 去重。会读取用户与项目设置层；尚未实现 Claude Code 的插件与托管策略层，项目信任通过编辑 `trustedProjects` 授予，而不是通过交互式提示。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是维护者的工作上下文：开放问题与尚未决定的探索方向。它明确不具权威性——已交付的行为、限制与既定理由以上文、包代码和相关 Agent Note 为准。

上面的延期缺口就是工作队列：插件与策略钩子层、交互式项目信任提示、会话启动投递门、`PreToolUse` 的 `updatedInput` 与 `allow` 预审批，以及其余不支持的事件。目前均无设计；官方 Claude Code 参考是实现其中任何一项的基线。

</details>
