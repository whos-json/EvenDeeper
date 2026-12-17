---
description: "面向 DeepSeek Harness 会话日志的模型侧 todo_write 工具：整表替换、单一会话归属、todos 投影、默认关闭的停止时续跑以及默认关闭的列表提醒，供选择、配置或排查该工具的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-todo

[English](README.md) | 中文

## 概述

`dsh-tool-todo` 为 agent（智能体）提供一份可用于规划的结构化任务列表：把多步工作拆成具体任务、标记正在进行的工作、完成后逐项勾掉。列表跨轮次、跨重新打开的会话持续存在。一个开关控制是否允许多个任务同时 `in_progress`，可选的 `continueUntilDone` 开关在仍有未完成 todo 时让轮次继续，可选的 `reminder` 策略（默认关闭）则在列表未更新且经历指定条数 assistant 步骤后注入有界列表片段，并在配置后提示建立第一份列表。可选的 `stopGate` 在本轮没有修改、修改的文件无法解析、报告写入的文件在磁盘上为空或缺失、或项目检查失败时，每轮拦下一次停止。每次更新整体替换列表，只有拥有该列表的 agent 会话才能修改。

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

当你希望 agent 在工作时维护一份可见的任务列表时使用本包：规划多步工作、展示当前进行中的任务、记录完成情况。挂载它并设置并行开关是唯一的必填配置步骤；当长时间运行的 agent 需要周期性校准提示时，可将 `reminder.enabled` 设为 `true`。

### 何时选择

当某个 agent 会话应当拥有任务列表、且整表更新即可满足需求时选择它——这是规划工具的常见形态。当多个 agent 必须共享同一份列表、或需要逐项编辑时，请避开：列表只属于一个 agent，每次更新都会替换整个列表。它要求环境中确实存在 agent 会话；从不运行 agent 的纯自动化入口无法使用它。

### 最小配置

`allowParallelInProgress` 是必填项、没有默认值：省略它的组合会在加载时失败，非布尔值也会被拒绝。可能并发运行工作的 agent（subagent、后台命令、工作流扇出）设为 `true`，需要单活跃项纪律的设为 `false`。

`reminder` 为可选配置且默认关闭（`enabled: false`），因此 `dsh-base` 等组合在未显式启用前均保持关闭。当 `reminder.enabled` 为 `true` 时，`intervalSteps` 表示最新 Todo 写入或已交付提醒之后需要完成多少条 `assistant/message` 记录再注入提示（默认 `64`），`maxReminderChars` 按 JavaScript 字符串长度限制完整模型可见提醒（默认 `16384`）。Loader 会拒绝非整数或小于一的间隔，也会拒绝无法保留固定指引与截断提示的过小字符上限。

`continueUntilDone` 为可选项，默认 false；见[停止时续跑](#continuation-at-stop-attempts)。另外三个 `reminder` 字段只在不存在未完成列表时生效：`emptyListIntervalSteps`（默认 `0`，关闭）设置在空列表提醒之前需要多少条没有未完成列表的 assistant 消息，`emptyListMaxPerTurn`（默认 `2`，至少 `1`）限制不存在未完成列表时每轮的提醒数，`promptNudge`（默认 `false`）在列出多个交付物的请求的第一次模型调用之前加入多交付物提醒。EvenDeeper 的 Standard、PTC 与 Claude 预设设置 `continueUntilDone: true`、`reminder.enabled: true`、`emptyListIntervalSteps: 2` 与 `promptNudge: true`；Claude 预设另外设置 `reminder.intervalSteps: 10`，接近 Claude Code 的提醒节奏。

```yaml
- name: '@deepseek-ai/dsh-tool-todo'
  config:
    allowParallelInProgress: true
    continueUntilDone: true
    reminder:
      enabled: true
      intervalSteps: 64
      maxReminderChars: 16384
      emptyListIntervalSteps: 2
      emptyListMaxPerTurn: 2
      promptNudge: true
    stopGate:
      enabled: false
      parse: true
      checks: true
      checkArtifacts: false
      maxRetries: 1
      parseTimeoutMs: 5000
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `allowParallelInProgress` | 必填 | 是否允许多个 todo 同时处于 `in_progress`；同时选择模型描述中的活跃状态条款 |
| `reminder.enabled` | `false` | 是否在获准模型步骤中注入过时列表更新提醒 |
| `reminder.intervalSteps` | `64` | Todo 写入或已交付提醒与下一次提醒之间的 assistant 消息数 |
| `reminder.maxReminderChars` | `16384` | 一条完整模型可见提醒的字符上限 |
| `continueUntilDone` | `false` | agent 在仍有未完成 todo 时尝试停止，则在同一轮次内继续 |
| `reminder.emptyListIntervalSteps` | `0` | 空列表提醒之前没有未完成列表的 assistant 消息数；`0` 表示关闭 |
| `reminder.emptyListMaxPerTurn` | `2` | 不存在未完成列表时每轮的提醒数，多交付物提醒也计入 |
| `reminder.promptNudge` | `false` | 在进入的用户文本列出多个交付物的步骤上注入多交付物提醒 |
| `stopGate.enabled` | `false` | 本轮没有修改、修改的文件无法解析、报告写入的文件为空或缺失、或检查失败时，每轮拦下一次停止尝试 |
| `stopGate.parse` | `true` | 停止前解析修改过的 `.json`、`.js`/`.mjs`/`.cjs` 与 `.py` 文件 |
| `stopGate.checks` | `true` | 最近一次测试、构建或类型检查命令失败且其后没有运行任何命令时拦下停止 |
| `stopGate.checkArtifacts` | `false` | 报告写入成功的文件在磁盘上为 0 字节或缺失时，停止前将其记为发现 |
| `stopGate.maxRetries` | `1` | 允许停止前每轮的闸门消息数 |
| `stopGate.parseTimeoutMs` | `5000` | 一个解析子进程在被跳过前最多运行的毫秒数 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-todo)是每个受支持字段的穷尽式真源。

### 每次调用做什么

agent 每次更新都发送完整列表；新列表替换旧列表，因此没有部分更新或逐项编辑。每个条目是一句简短的任务描述，外加 `pending`、`in_progress` 或 `completed` 状态。成功的更新会返回新的计数——`Updated todo list: <pending> pending, <inProgress> in progress, <completed> completed.`——UI 随即展示新计划。任务描述为空或重复、条目带有描述与状态之外的字段、或（禁用并行时）多个任务被标记为进行中，这些情况下更新都会明确失败。

### 单一所有者

任务列表属于创建它的那一个 agent 会话——subagent 与其他 agent 各自维护自己的列表，不存在跨 agent 共享列表的方式。来自 agent 会话之外的调用会被拒绝，因此 agent 会得知更新失败，而不是被静默丢弃。如果你需要多个 agent 共享同一份列表，本包不提供该能力。

### 建议性提醒的触发与重置规则

当 `reminder.enabled` 为 `true` 时，只有在最新 `todo/write` 至少包含一个 `pending` 或 `in_progress` 条目、其后至少存在 `reminder.intervalSteps` 条 `assistant/message` 记录、且当前 agent 的工具视图仍暴露 `todo_write` 时，提醒才会到期。插件会在下游 `agent/pre-step` listener 接受该步骤后评估这些条件；拒绝或取消不会加入任何内容。

每次 `todo/write` 都会重置计数。只包含 `completed` 条目的替换列表或空替换列表也会停用提醒，直到后来写入未完成列表。已交付的提醒会再次重置计数，因此未变化的列表只有经过完整间隔后才能再次产生提醒。

### 空列表提醒与请求提示

当不存在未完成列表且 `reminder.enabled` 为 `true` 时，获准步骤上可能触发两种提示，两者合计每轮最多 `emptyListMaxPerTurn` 次。设置 `promptNudge: true` 时，进入的用户消息看起来包含多个交付物的步骤会收到多交付物提醒，因此它在模型的第一次调用之前到达。请求满足以下任一条件即视为多交付物：三行或更多列表行（`1.`、`1)`、`-`、`*`、`•`），三个或更多不同的类文件名（扩展名为两到五个字符），或两个或更多顺序词“then”“after that”“afterwards”“finally”。否则，当 `emptyListIntervalSteps` 大于 `0` 时，空列表提醒会在相应条数没有未完成列表的 assistant 消息之后触发；同一轮次内之后的每一次都等待上一次的两倍（使用预设值时为 2、4、8……）。每轮计数在 `turn/start` 时重置。两种提示都只是建议：模型仍可能不建列表。

<a id="continuation-at-stop-attempts"></a>
### 停止时续跑

设置 `continueUntilDone: true` 时，若某个 agent 仍能看到 `todo_write`、有未完成条目且本轮写过列表，它的 `agent/turn-stopping` 事件会把一条续跑消息注入同一轮次。从更早轮次带过来的列表，只有在 agent 再次写入后才会让本轮继续，因此不相关的新请求不会被引回旧工作。没有减少未完成数量的停止尝试记为一次停滞。连续第四次停滞改为要求报告阻碍；第五次时插件拒绝下一次 pre-step，轮次随之结束。取消不会加入任何内容。续跑无法发现模型从未列出或过早标记完成的工作。

会话日志是调度权威。启用提醒时，插件会在 `ctx.sessionProjections` 上注册一个仅限宿主的 `todoReminder` 单元，用来折叠 `todo/write`、自身 `todo-reminder` 快照消息和 `assistant/message` 记录，而不暴露 wire 视图。因此，重新打开的 Session、经过压缩的对话以及从检查点恢复的 Session 都能保留当前由写入方记录的列表与提醒节奏，不会形成第二份权威 Todo 副本，也不新增会话事件。面向客户端的 `todos` 投影会在下一次 `turn/start` 时清空，提醒刻意不读取该投影，因为写入方记录的未完成列表在后续轮次仍可能需要校准。

<a id="stop-gate"></a>
### 停止闸门

启用 `stopGate.enabled: true` 后，模型直接发起的轮次在 `agent/turn-stopping` 事件时会检查本轮自身的工具结果，并注入一条列出所有发现的继续消息：

- **没有修改**——本轮用户消息要求修改（fix、add、implement 等编辑动词，且不是提问句式），但没有任何文件工具结果修改过文件。仅通过 shell 命令完成的修改不会被看到。
- **解析失败**——启用 `parse` 时，本轮通过 `write`、`edit` 或 `apply_patch` 修改且仍存在的每个文件都会被解析：`.json` 用 `JSON.parse`；挂载了 `subprocess` 服务时，`.js`、`.mjs`、`.cjs` 用 `node --check`，`.py` 在 PATH 上有 `python3` 或 `python` 时用 `python -m py_compile`。每个子进程最多运行 `parseTimeoutMs`；超时、缺少解释器，或输出中没有 `SyntaxError`、`IndentationError` 或 `TabError` 行时都不算发现。
- **空产物**——启用 `checkArtifacts` 时，停止前检查本轮通过 `write`、`edit` 或 `apply_patch` 修改的每个文件在磁盘上的状态：写入报告了内容，但文件为 0 字节或已不存在，即为一条发现。
- **检查失败**——启用 `checks` 时，本轮最近一条看起来是测试、构建或类型检查的 shell 命令（npm、pnpm、yarn 或 bun 的 test 或 build、pytest、`node --test`、tsc、vitest、jest、cargo test、go test、make test 等）以非零退出，且其后没有运行其他 shell 命令。

同一轮注入 `maxRetries` 条闸门消息后，允许停止。取消不会追加任何内容。闸门默认关闭。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释工具背后的设计决策，并指出实现它们的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

本工具建立在四项承诺之上：

- **整表替换、日志承载状态。** 模型重新发送整个列表；`todo/write` 快照存放在事件溯源的会话日志上，持久性、回放与恢复重建都来自日志而非服务。
- **单一所有者。** 列表属于调用 agent 会话；不存在共享或 swarm 作用域，非 agent 调用方会被拒绝。
- **部署策略，而非编码规则。** `allowParallelInProgress` 是必填组合选择，因为工具无法观测运行时并发；`reminder` 是保留在所属包内的可选策略。
- **校验确保日志快照如实反映输入。** schema 层拒绝未知键、`execute` 层拒绝空或重复 content，使持久快照与模型自认为写入的内容一致。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config` schema、工具注册、`todos` 投影单元、`MessageSourceMap` 扩充 |
| [`src/stop-gate.ts`](src/stop-gate.ts) | 可选的停止前验证闸门：没有修改、解析失败、空产物与检查失败四类发现 |
| [`src/reminder.ts`](src/reminder.ts) | 仅限宿主的 `todoReminder` 投影注册、pre-step 提醒触发与有界片段渲染 |
| [`src/types.ts`](src/types.ts) | `todos` 投影键声明及其载荷类型的唯一归属地 |
| [`src/client.ts`](src/client.ts) | 客户端命名空间对类型出口的再导出 |

### 导出形状

本插件是函数／命名空间插件：导出 `name`、`inject`、`Config`、`apply`，没有默认导出。多余的 `export default` 会让 Loader 的 `unwrapExports` 折叠模块并丢弃 `inject`（参见 [postmortem 0001](../../../docs/postmortem/0001-acp-default-export-drops-inject.zh.md)）。

### 会话投影

当组合挂载 `ctx.sessionProjections`（[`@deepseek-ai/dsh-session-projection`](../../session/session-projection/README.zh.md)）时，本包在注入的子插件中注册 `todos` 单元：投影即有效计划——最新的整份 `todo/write` 列表，首次写入前为 `null`。下一轮次开始时，仍有未完成条目的列表会被保留（与 Claude Code 的 TodoWrite 列表一致），已全部完成的列表则被清空；`turn/end` 保留刚完成的清单。仅限宿主的 `todoWrittenThisTurn` 单元记录当前轮次是否写过列表，供续跑使用。该键在此处合并进 `SessionProjectionMap`；载体通过历史尾页与 `session/projection` 推送帧提供该值。当 `reminder.enabled` 为 `true` 时，[src/reminder.ts](src/reminder.ts) 还会注册仅限宿主的 `todoReminder` 单元（无 wire 视图），用于追踪自上次写入或提醒以来的未完成 Todo 条目与 assistant 消息。

### 调用机制

每次调用都会先校验提交的列表是否符合 schema，拒绝不一致的输入，成功后把完整快照作为 `todo/write` 会话事件追加并返回新的计数；当前列表始终是日志中最近一次 `todo/write`（回放时后写覆盖先写）。启用提醒且需要截断时，`renderReminder` 会保留一个以已完成工作和首个未完成条目交界处为中心的连续片段，依次优先保留首个未完成条目、紧邻其前的已完成条目及后续工作，再用剩余字符容纳更早的已完成条目；提醒来源声明 `kind: 'todo-reminder'` 与 `form: 'snapshot'`，并在一个命名 section 中镜像模型可见文本。确切步骤见 [src/index.ts](src/index.ts) 与 [src/reminder.ts](src/reminder.ts)。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从会话子系统逐步进入组页面与生成的目录。

- [Todo 子系统](../../../docs/subsystems/todo.zh.md)——`todo/write` 事件载荷、归属规则与 `TodoItem`。
- [todo 组映射](../README.zh.md)——同级组页面及其包表格。
- [生成的工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-todo)——模型接收的 `todo_write` schema。
- [生成的配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-todo)——每个受支持配置字段及其源声明。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型会看到生成的 [`todo_write` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-todo)：一个对象，含一个必填的 `todos` 数组，元素为 `{ content, status, activeForm? }`，其中 `activeForm` 是 Claude Code 发送的可选进行时标签，`status` 为 `pending`、`in_progress` 或 `completed`。`todos` 描述说明每次调用都会替换整个列表；工具描述中的活跃状态条款跟随 `allowParallelInProgress`。

#### Token 影响

工具可见的每个请求都有固定 schema 开销；在给定配置下描述与 schema 保持稳定。

#### KV Cache 影响

定义与可见性不变时前缀保持稳定。插件生命周期或作用域限制可能使从此 schema 起的复用失效。

### 工具调用历史与结果

#### 模型看到什么

每次 assistant 工具调用都会在参数中保留整个替换列表。成功时原样返回 `Updated todo list: <pending> pending, <inProgress> in progress, <completed> completed.`。稳定失败文本为 `Error: invalid arguments: todos[<i>].content must be a non-empty string`、`Error: invalid arguments: todos[<i>].content duplicates "<content>"`，以及——仅在部署设置 `allowParallelInProgress: false` 时——`Error: invalid arguments: at most one task may be in_progress (got <n>)`，均为 `ToolArgsError` `INVALID_ARGS`；另有 `ToolContextUnavailableError` `TOOL_CONTEXT_UNAVAILABLE` 的 `Error: todo_write requires an owning agent session`。完整的 `todo/write` 会话事件是 UI 与回放状态，而非第二条模型消息。

#### Token 影响

token 用量随模型每次提交的完整列表增长，这些调用参数会保留到压缩（compaction）。结果本身很小且形状固定。

#### KV Cache 影响

仅追加；新可见内容位于可复用请求前缀之后，不会使既有 KV-cache 条目失效。

### 过时列表提醒快照

#### 模型看到什么

仅当 `reminder.enabled` 为 `true` 且间隔到期时，下一个获准请求会收到一条保留的用户角色消息。`<items>` 包含最新 Todo 列表中的完整条目行，每个条目保留原始编号并占一行 `[status]`，内容使用 JSON 引号。如果完整消息超过 `reminder.maxReminderChars`，片段会以最后一个已完成条目和首个未完成条目为中心，并包含精确标记 `[todo items outside this excerpt omitted; rebuild or clear the list instead of guessing their contents]`。

##### 提醒模板

```markdown
<system-reminder>
An open task list has remained unchanged while the work continued. Reconcile it with actual progress before proceeding when the list is still useful. Invoke `todo_write` with `todos` set to the entire replacement array: move finished work to `completed` as soon as it finishes, mark work currently underway `in_progress`, and leave later work `pending`. Rebuild the array when its items no longer match the task. If tracking adds no value, clear the recorded list with `todos: []`. Keep this maintenance note out of the response to the user.

Current todo list:
<items>
</system-reminder>
```

##### 空列表提醒模板

```markdown
<system-reminder>
No open task list is recorded for this work. If the task has three or more distinct steps or the user asked for several things, call `todo_write` now with one todo per step and keep it updated as you go. Skip it for questions and single small edits. Keep this maintenance note out of the response to the user.
</system-reminder>
```

##### 多交付物提醒模板

```markdown
<system-reminder>
This request lists several deliverables. Before your first other tool call, call `todo_write` with one todo per deliverable, then keep it updated as you go. Keep this maintenance note out of the response to the user.
</system-reminder>
```

#### Token 影响

当 `reminder.enabled` 为 `false`（默认）或提醒未到期时为零 token。启用并到期时，每次已交付提醒都会把固定指引和围绕第一个未完成条目截取的有界列表片段加入保留历史，直到压缩遮蔽它；`reminder.intervalSteps` 限制频率，`reminder.maxReminderChars` 限制每条模型可见提醒。

#### KV Cache 影响

仅追加；提醒位于可复用请求前缀之后。后续提醒会再增加后缀，而压缩可能替换较早的可见区间。

### 续跑消息

#### 模型看到什么

仅在 `continueUntilDone: true` 时，带有未完成条目的停止尝试会向同一轮次追加一条注入的用户角色消息。未完成任务的 JSON 截断为 8192 个字符。三次停滞之后，第一行替换为阻碍报告请求。

##### 续跑模板

```markdown
Continue the current request. Execute and verify the remaining work before stopping. Update todo_write with the full list. Respect cancellation, scope and approvals. Never clear an unresolved task to exit.
Open tasks: <JSON array of open item contents>
```

##### 阻碍报告模板

```markdown
No further progress. Report the concrete blocker and unfinished tasks. Do not claim success.
Open tasks: <JSON array of open item contents>
```

#### Token 影响

每次带有未完成条目的停止尝试一条简短消息；一串停滞最多五次尝试后结束。

#### KV Cache 影响

仅追加；该消息位于可复用请求前缀之后。

### 停止闸门消息

#### 模型看到什么

仅在 `stopGate.enabled: true` 时，有发现的停止尝试会向同一轮追加一条注入的用户角色消息（来源 `stop-gate`），每轮最多 `maxRetries` 次。

##### 停止闸门模板

```markdown
Before stopping, verification found:
- <finding>
Fix this and verify, or, if it is intended or no file change was needed, say so plainly in your final reply.
```

#### Token 影响

闸门关闭或没有发现时为零 token；每次拦下的停止一条简短消息，引用的每条错误行最多 300 字符。

#### KV Cache 影响

仅追加；该消息位于可复用请求前缀之后。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明工具或可选提醒何时不合适。它们是当前包约束，不是任务积压。

- **仅单一所有者作用域**——列表属于唯一调用 agent 会话；subagent、共享与 swarm 作用域是有意设置的限制，非 agent 调用方会被拒绝。
- **条目形状刻意保持最小**——`content` 加三态 `status`；整表替换不需要稳定 id、优先级或 active-form 字段。
- **整表替换是唯一操作**——没有部分更新、没有回读工具、没有逐项编辑；模型每次调用都必须重新发送完整列表。
- **提醒仅提供建议且默认关闭**——默认 `reminder.enabled: false`；启用后，过时列表提醒仅在写入未完成 `todo/write` 并经过 `intervalSteps` 条 assistant 消息后建议更新，空列表提醒与多交付物提醒只建议建立第一份列表，它们都不会阻止最终回答，也不会据此判定任务已完成；过时列表提醒可能省略活跃交界以外的条目。
- **停止闸门读取工具结果，而非工作区**——它只从文件工具结果看到文件修改；`checkArtifacts` 只把这些报告写入的同一路径对照磁盘核实，不会发现其他修改；它以词法识别检查命令与修改请求，并且在 `maxRetries` 条消息后无论发现是否修复都允许停止。
- **多交付物检测基于词法**——列表行、文件名与顺序词计数会漏掉纯叙述的请求，也可能在粘贴的、并非任务集合的列表上触发。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是维护者的工作上下文：未决问题与尚未决定的方向。它明确不具权威性——已交付行为与限制以上文和包代码为准。

#### 未来：跨 agent 与共享列表

单一所有者作用域是有意设置的限制，跨 agent 或共享列表仍是独立的未来设计：它们需要逐项日志增量与显式作用域选择，并会改变模型可见约定。目前尚不存在设计。

</details>
