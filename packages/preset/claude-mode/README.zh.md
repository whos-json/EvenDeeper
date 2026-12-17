---
description: "Claude 模式编排行：按轮分流、类型化子智能体、自定义智能体文件和协调者护栏，供配置或排查 claude preset 的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-claude-mode

[English](README.md) | 中文

## 概述

`dsh-claude-mode` 让 `claude` agent preset 按 Claude Code 的方式编排，并针对小型本地模型调优，使其在大任务中不丢失进度。每个用户请求无需模型调用即被分类为问题（`answer`）、小改动（`direct`）或大任务（`coordinate`），并由路由提示告诉智能体如何工作。在 coordinate 路由上，根智能体是精简的协调者：它用 `todo_write` 制定计划，并通过 `agent` 工具把每一项交给一次性子智能体，因此探索、分析和执行都在子上下文中进行，只有报告返回。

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

`claude` preset 在其委派组中挂载本行，替代通用的 `subagent` spawn 工具。子智能体在同一 preset 下启动，因此本行也负责执行每个子智能体的类型限制。

### 配置

```yaml
- id: claude-mode
  name: '@deepseek-ai/dsh-claude-mode'
  config:
    provider: spawn
    toolName: agent
    maxParallelWorkers: 3
    presetTypes:
      ptc: ptc
    userAgentsDir: !!js dshHomePath('agents')
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `provider` | `spawn` | 启动子智能体所用的 `ctx.subagents` provider |
| `toolName` | `agent` | 面向模型的委派工具名 |
| `routeReminder` | `true` | 为根智能体添加按轮路由提示 |
| `enforceCoordination` | `true` | 在 coordinate 路由上拒绝根智能体的 `write`、`edit`、`apply_patch` 和 `str_replace_editor` 调用，让改动交给 worker |
| `largeTextChars` | `600` | 改动请求达到该长度即视为大任务 |
| `maxParallelWorkers` | `3` | 一个父智能体同时运行的 worker（可修改文件的类型）数量 |
| `maxRedelegations` | `1` | 某项返回部分报告后可再次委派的次数，超过后协调者必须上报 |
| `presetTypes` | `{}` | 额外的 `subagent_type` 值，在另一个 agent preset 下启动子智能体 |
| `userAgentsDir` | 无 | 用户智能体目录，先于项目目录读取 |
| `projectAgentsDirs` | `.claude/agents`、`.evendeeper/agents` | 项目智能体目录，相对项目根目录 |
| `ledger` | 关闭 | `.evendeeper/run/<session id>/` 下的计划与笔记文件，提供给 worker，上限分别为 4,000 和 8,000 字符 |
| `noProgressGuard` | `false` | 拒绝最近两份报告证据相同的任务 |
| `roundBudget` | `0` | 每个根 Session 的委派次数；`0` 表示不限 |
| `cutoffNotes` | `false` | 把部分（被截断的）报告追加到 ledger 笔记文件 |
| `verifier` | `false` | 要求协调者在完成委派项前重跑其检查并通过 |
| `scopeGuard` | `false` | 拒绝新增条目内容中没有 `requirement:` 行（指明缺少该条目会失败的需求）的 `todo_write` |
| `finalizer` | `false` | 用完轮次预算后允许最后一个 worker 把工作带到最佳完整状态 |
| `brainstorm` | `false` | 在大任务的第一个 worker 之前请求一个只读的方案与陷阱分析智能体 |
| `exploreBudget` | `0` | coordinate 请求中两次委派之间根智能体允许的 `read`、`grep` 和 `glob` 调用数；`0` 表示不限（建议：4） |
| `briefMinChars` | `0` | 可修改文件的智能体类型的最短任务说明长度；`0` 表示关闭（建议：200） |
| `escalateSteps` | `0` | direct 路由超过该步数后，用一条提示建议切换到 coordinate；`0` 表示关闭（建议：25） |
| `escalateFiles` | `0` | direct 请求编辑该数量的文件后给出同一提示；`0` 表示关闭（建议：6） |
| `reportMaxChars` | `0` | 进入根上下文的子智能体报告的最大字符数；`0` 表示关闭（建议：2,500） |
| `maxTokensContinuations` | `3` | 响应因输出 token 上限停止后，每轮自动续写的次数；`0` 表示关闭 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-claude-mode)是所有可接受字段及其 JSDoc 的完整来源。

### 智能体类型

| 类型 | 工具 | 项目指令 | 用途 |
|---|---|---|---|
| `explore` | 只读 | 不提供 | 查找文件、符号和事实；给出带 file:line 的简明结论 |
| `plan` | 只读 | 提供 | 列出文件、检查和风险的编号步骤计划 |
| `worker` | 全部 | 提供 | 只执行一个 ledger 项并运行其检查 |
| `general` | 全部 | 提供 | 不适合其他类型的工作 |

每种类型都以 Result、Files changed、Evidence 和 Open issues 这几个报告标题结尾。因步数预算停止的子智能体改用 Done、Remaining 和 Findings 作答，协调者将其视为部分完成。

### 自定义智能体

`userAgentsDir` 和项目智能体目录中带 Claude Code frontmatter 的 Markdown 文件会成为额外类型；同名时项目文件覆盖用户文件。必填 `name`（小写）和 `description`；`tools` 是逗号分隔的 Claude Code 或 EvenDeeper 工具名（`Read, Grep, Bash`）；`model` 写成 `provider/model`，省略则继承父智能体的路由。正文是子智能体完整的系统提示词 persona。无法使用或与内置类型重名的文件会被记录并跳过。自定义类型列在根智能体的运行时上下文中。

### 协调者护栏

委派的 todo 项只有在其报告的 Evidence 表明检查已运行，或协调者在报告之后运行过通过的 shell 检查时，才能被标记为完成。部分完成的项可再委派 `maxRedelegations` 次；之后工具会拒绝，智能体需告知用户。每个子智能体结束后会有一条报告检查提示说明结论。委派护栏状态保存在内存中，重启后从空开始。

精简协调者检查让小模型的根上下文保持精简，默认全部关闭。`exploreBudget` 在 coordinate 请求用完预算后拒绝根智能体继续调用 `read`、`grep` 和 `glob`，并提示委派一个带精确问题的 `explore` 智能体；任何一次委派都会重置计数，Session ledger 目录中的文件不计入。`briefMinChars` 拒绝发给可修改文件类型的过短任务说明，并给出检查清单：目标、文件或范围、约束、完成标准和验证方式。`escalateSteps` 和 `escalateFiles` 在 direct 请求超过步数或编辑了相应数量的文件时，每个请求追加一条提示，建议改用 todo 计划和 worker。`reportMaxChars` 在较长的子智能体报告进入根之前将其缩短，预算按报告的各标题段分配，并把全文保存到 `<ledger dir>/<session id>/reports/<child session id>.md`。

### 输出上限续写

响应因输出 token 上限停止时，轮次本会在工作做到一半时结束。每轮最多 `maxTokensContinuations` 次，插件向同一轮次注入一条 `<system-reminder>`，让模型不复述、直接继续。被截断响应中的工具调用从不执行；提醒会逐一点名，并要求模型以更小的调用重新发送。每轮计数保存在内存中。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 路由

`classifyTurn` 对请求文本中的信号计分：列出的多项交付物和串联动作各计一分；五个及以上列表项、带改动动词的大范围词语或较长的改动请求各计两分。两分即路由到 `coordinate`；否则问题路由到 `answer`，其余路由到 `direct`。一个 `agent/pre-step` 监听器对每一步进入的用户文本分类，并把路由提示作为 `form: 'notice'` 的 `claude-mode` 用户消息追加，使对话记录在折叠行上显示路由。

### 子智能体类型限制

`agent` 工具在子智能体第一条消息开头写入一行类型头，例如 `[agent type: explore; access: read-only; project-instructions: off]`。一个 Session projection 记录来自其他智能体的第一条消息的类型头，一个 `ctx.tools.guard()` 检查用 `dsh-tool-permission-rules` 的只读允许列表拒绝超出类型权限的调用。`agent-instructions/omit` bail 事件为不需要指令文件的类型屏蔽指令文件。

每个子智能体还带有自己的 persona 和工具列表。`agent` 工具在启动请求中传入 `persona` 和 `toolFilter`：内置类型得到共用的子智能体 persona 加上类型指令，自定义类型得到文件正文，预设类型保留其预设的 persona。该 persona 替换根智能体的 persona 前缀，因此子智能体看不到协调者或路由规则。只读类型和带 `tools` 列表的自定义类型会得到一份针对父智能体工具的拒绝列表，被拒绝的工具不会出现在它们的工具 schema 中；上面的 guard 仍检查每一次调用。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config`、`agent` 工具、提示、守卫和类型 projection |
| [`src/classify.ts`](src/classify.ts) | 确定性请求路由 |
| [`src/types.ts`](src/types.ts) | 内置智能体类型、类型头和子智能体提示组装 |
| [`src/report.ts`](src/report.ts) | 报告分节与结论 |
| [`src/coordinator.ts`](src/coordinator.ts) | 每个 Session 的 ledger、护栏和 `ClaudeModeError` |
| [`src/lean.ts`](src/lean.ts) | 探索预算、任务说明检查清单和 direct 路由升级提示 |
| [`src/agents.ts`](src/agents.ts) | 自定义智能体文件加载和工具名映射 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [tool-subagent 包](../../subagent/tool-subagent/README.zh.md) — 本行在 claude preset 中替代的通用委派工具。
- [tool-permission-rules 包](../../guard/tool-permission-rules/README.zh.md) — explore 与 plan 智能体使用的只读允许列表。
- [生成的配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-claude-mode) — 所有可接受的配置字段。

-----

<a id="model-experience"></a>
## 模型体验

### 路由提示

#### 模型看到什么

根智能体中每个新的用户请求之后都有一条 `<system-reminder>`，说明路由及其工作方式；子智能体结束后会追加报告检查提示，每项一行结论。子智能体以类型 persona 作为系统提示词，并在任务前看到自己的类型头和报告格式。

#### Token 影响

每个用户请求的路由提示约 40 到 200 个 token，每个结束的子智能体的报告检查约 40 个 token。子智能体的工具输出从不进入父智能体，只有其最终报告进入；设置 `reportMaxChars` 时报告会被截短到该上限。升级提示每个请求最多一次，约 60 个 token。

#### KV Cache 影响

提示追加在请求之后，因此之前的消息保持不变且可复用。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **启发式路由** — 分类器只读取请求文本；简短的大请求可能被路由到 `direct`，`escalateSteps` 和 `escalateFiles` 只会提示，不会改变路由。
- **shell 探索不计入预算** — `exploreBudget` 只统计 `read`、`grep` 和 `glob`；根智能体的 `cat`、`rg` 等 shell 命令不计入。
- **内存中的护栏** — ledger 结论、尝试次数和轮次计数在进程重启后重置。
- **无 worktree 隔离** — worker 共享父智能体的检出目录。
- **续写计数在内存中** — 输出上限续写计数在进程重启后重置。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
