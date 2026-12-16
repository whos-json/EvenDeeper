---
description: "建议性循环卫生 guard：当 agent（智能体）重复完全相同的工具调用时提醒模型，供选择、配置或排查此插件的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-repeat-tool-reminder

[English](README.md) | 中文

## 概述

本包帮助模型跳出以相同参数反复调用同一工具却没有进展的循环。达到配置的重复次数时，它会要求模型检查上一次结果并改变方法或结束任务；默认情况下绝不阻止调用。每个 agent 的重复分别跟踪，新的用户消息会清除计数。`dsh` 基础组合包在重复 3、5、8 次时提醒。可选设置还能检测编辑抖动，在循环比提醒更持久时拒绝本轮余下的工具调用、拒绝原样重试刚失败的命令、在缺失产物的错误后给出提示，并提醒持续探索而不做修改的轮次。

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

当模型应当自行发现自己在相同工具调用上循环时，挂载此插件。无需学习或接线：`dsh` 基础组合包已经运行它，默认值适用于大多数会话——想更早、更晚或在更少的工具上收到提醒时，调优下面的阈值与工具范围即可。

### 何时选择

当模型长时间自主工作、且卡住的循环是你想用建议而非强制来打破的失败模式时，选择它。当相同的重复是合理且必须不受打扰地运行时——guard 只会提醒，提醒只是重复调用之后的一条小消息——以及必须捕获近似变体时（因为只有精确重复——同一工具、同一参数且与属性顺序无关——才会被检测到），避免使用它。

### 设置阈值与范围

想改变提醒何时触发或覆盖哪些工具时，用配置挂载插件：

```yaml
- name: '@deepseek-ai/dsh-repeat-tool-reminder'
  config:
    thresholds: [3, 5, 8]        # remind at 3, 5, and 8 consecutive repeats
    include: []                  # track every tool; list patterns to track only some
    exclude: [todo_write]        # never track these tools
    restartCountAfter: [wait_agent] # these calls restart the count without counting
    argumentsPreviewChars: 500   # cap on arguments shown in the detailed reminder
    thrash:
      enabled: false             # opt in to edit-thrash reminders
      revertRepeats: 2           # remind when a file returns to earlier content this often
      failureRepeats: 3          # remind after this many fixes end in the same failure
    escalate: false              # opt in to refusing tools after a loop outlives a reminder
    recovery:
      enabled: false             # opt in to refusing failed-command retries and missing-artifact hints
    stall:
      enabled: false             # opt in to the stall reminder
      steps: 8                   # idle model steps before it
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `thresholds` | `[3, 5, 8]` | 触发提醒的重复次数 |
| `include` | `[]` | 只跟踪这些工具；空表示所有工具 |
| `exclude` | `[]` | 绝不跟踪这些工具；对它们的调用既不计数也不重置 |
| `restartCountAfter` | `[]` | 对这些工具的成功调用会结束当前计数且自身不计数，失败的调用照常计数；`dsh` 基础组合包列出 `wait_agent`、`job_output` 和 `ask_user_question`，因此等待 subagent、后台任务或用户回答不会收到提醒 |
| `argumentsPreviewChars` | `500` | 详细提醒中显示多少字符的重复参数 |
| `thrash.enabled` | `false` | 编辑抖动检测结果是否产生提醒 |
| `thrash.revertRepeats` | `2` | 同一文件回到先前内容状态多少次后提醒 |
| `thrash.failureRepeats` | `3` | 连续多少次编辑尝试都以同一失败结束后提醒 |
| `escalate` | `false` | 同一轮内提醒之后再次检测到循环时，是否拒绝后续工具调用 |
| `recovery.enabled` | `false` | 是否拒绝原样重试刚失败的命令，并在缺失产物的错误后附加提示 |
| `stall.enabled` | `false` | 一轮持续探索而不做修改时，是否给出一次转向实现的提醒 |
| `stall.steps` | `8` | 连续多少个既没有修改文件也没有运行新命令的模型步骤后给出停滞提醒 |

无效配置会在启动时以清晰错误失败——空的 `thresholds` 列表、小于 2 的重复次数、重复值或小于 1 的 `thrash` 次数或 `stall.steps`——绝不会静默改变行为。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-repeat-tool-reminder)记录每个受支持的值。

### 你会得到什么

按默认值，以相同参数重复同一调用的模型会在第三次重复时收到简短提醒——先分析上一次结果再调用——并在第五次和第八次收到详细提醒，列出工具与重复参数，使其决定改变方法、收集更多证据还是结束任务。只统计模型直接发起的调用，包括 `run_code`；PTC 程序内部的调用既不递增也不重置计数。新的用户消息会清零计数，因此全新指令绝不会被当作循环。`dsh` 基础组合包还把 `wait_agent`、`job_output` 和 `ask_user_question` 列入 `restartCountAfter`，因此反复等待 subagent、后台任务或用户回答不会收到提醒；并把 `todo_write`、`team_task_update` 和 `update_goal` 列入 `exclude`，因此穿插在重复调用之间的这些更新不会掩盖循环。提醒出现在重复调用的结果之后、归属于插件，模型像阅读任何其他消息一样阅读它。

### 编辑抖动与升级

启用 `thrash.enabled` 后，guard 还会观察其值带有 `path` 与 `after` 文本的工具结果，即 `edit` 和 `write`。当同一文件回到已有内容达到 `revertRepeats` 次，或同一命令在连续 `failureRepeats` 次编辑尝试后都以相同的规范化错误行失败时，会触发提醒。失败指失败的工具结果，或 `exitCode` 非零的命令结果（如 `bash`）；未经编辑的重跑不计数，命令通过一次即结束其连续计数。提醒要求模型停止编辑、说明根因假设，并在再次编辑前阅读错误与代码。

启用 `escalate` 后，一轮中第一次重复或抖动检测照常提醒，同一轮的下一次检测则改为指示模型停止调用工具，并向用户报告自己卡住了，说明尝试过什么、持续存在的错误、假设以及需要什么。从那时起直到本轮结束，模型直接发起的工具调用都会以 `TOOL_LOOP_STUCK` 失败。如果模型在该指示之后仍调用工具，本轮会在下一次模型请求前以 blocked 结束。下一轮开始时工具恢复可用。

### 恢复规则与停滞提醒

启用 `recovery.enabled` 后，模型直接发起、其 `command` 参数（空白规范化后）与最近一条以非零退出码结束的命令相同的调用会以 `TOOL_REPEAT_FAILED` 失败，原因为「this exact command just failed and nothing changed; change something first」。一次成功的文件修改，或另一条以 0 退出的命令，会重新允许该重试。失败的调用或非零退出的命令，如果输出指出缺失的文件、模块、包或命令（`ENOENT`、`Cannot find module`、`No module named`、`command not found` 等），会在结果之后收到一行提示，要求先处理该产物或检查依赖，每个不同的错误行只提示一次。

启用 `stall.enabled` 后，一个模型步骤若既没有修改文件，也没有运行自上一条用户消息以来未见过的命令，就计为空闲。连续 `stall.steps` 个空闲步骤后，模型每条用户消息最多收到一次提醒：「you've explored for N steps without changing anything; switch to implementing and testing, or report a concrete blocker」。提醒只在最近一次 `todo_write` 结果报告有未完成项，或 agent 已尝试过编辑时触发，因此纯提问的轮次不会收到。两个选项默认都关闭。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释 guard 如何检测重复并投递提醒，并指出实现它的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

guard 建立在四项承诺之上：

- **仅建议，不否决。** guard 用模型上下文丰富 post-execute 决策；它从不阻止或改写调用，因此 `PostToolDecision` 阻止仍是后续监听器的事。可选的 `escalate` 与 `recovery` 模式通过 `ctx.tools.guard()` 注册拒绝调用，并通过 `agent/pre-step` 的 reject 结束本轮，绝不经由 post-execute 决策。
- **在 post-execute 中计数。** 检测运行在 `tools/post-execute` 上，被拒绝的调用同样会经过它；在那里计数让一个监听器即可覆盖所有尝试，无需跨事件状态。
- **精确匹配规范化。** 参数以循环的 `JSON.parse` 输出（或畸形参数 JSON 的原始字符串回退）到达 guard，因此 JSON 的值域就是全部输入域，深度键排序加 `JSON.stringify` 是完整、确定性的同一性判定——不存在 bigint、循环引用或 `undefined` 处理，因为没有输入路径能产生它们。
- **加载时快速失败。** `thresholds` 与 `argumentsPreviewChars` 在 `apply` 中校验并抛出错误，绝不回退到默认值。

### 检测：重复链

每个 agent 的链以「`(tool name, canonical arguments)`」为键——同一工具且规范化后参数相同（忽略属性顺序）的两次调用计为连续，换成另一条受跟踪调用则把计数重置为 1。链保存在 `WeakMap<Agent, Chain>` 中。

- **`restartCountAfter` 调用会结束链。** 匹配 `restartCountAfter` 的成功调用会在 `include`／`exclude` 生效前删除该 agent 的链，且自身从不计数，因此 `list_agents → wait_agent → list_agents` 在每次等待后重新计数。失败或被拒绝的调用照常进入链，因此反复读取不存在的 job id 仍会收到提醒。
- **不受跟踪的调用对链透明。** 被 `include`／`exclude` 排除的调用既不递增也不重置计数器，因此 `grep X → todo_write → grep X` 在 `todo_write` 被排除时仍算作连续两次 `grep X`——穿插进循环的记录类工具不能掩盖循环。
- **被拒绝的调用也计数。** 检测位于 `tools/post-execute`，被 `tools/pre-execute` 监听器拒绝的调用同样会经过它；模型反复尝试被拒绝的调用，恰恰是需要打破的循环。
- **忽略内部子调用和没有 agent 的调用。** 带有 `exec.parent` 的调用既不递增也不重置链；没有 agent 的调用没有需要提醒的模型，也没有可作为键的活跃 agent 对象。
- **按 agent 分键，用户提示词时重置。** 一个 agent 的重复绝不会触发另一个 agent 的提醒；用户提示词（`agent/pre-step`）会删除提交该提示词的 agent 链，对象生命周期限制弱引用条目的寿命，无需 dispose（资源释放）监听器。
- **仅驻留内存。** 从持久化恢复的会话以全新链开始——guard 是启发式提醒，而非记录在案的不变量，因此恢复后的提醒延后是可接受的代价。

### 提醒传递

提醒随 post-execute 决策的 `additionalContexts`（来源为 `{kind: 'repeat-tool-reminder', form: 'notice', summary: '<tool> × <count>'}`）传递，绝不替换 `content`：用于审计的 `tool/result` 事件仍保留工具自己的输出。循环会缓冲这段上下文，并在该步骤的工具结果之后作为注入的 `user/message` 追加，会话将其渲染为普通的合成用户消息——模型可见、带有来源归属，且无需新会话事件即可从会话日志重建。guard 始终通过 `next()` 委派，并把提醒放在下游决策的上下文数组之前，因此两种决策变体（包括被阻止的调用）都会收到提醒，同时每个条目保留自己的来源与元数据，下游阻止也保留其反馈与结构化错误标识。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config` schema、快速失败校验、链监听器、升级 guard |
| [`src/thrash.ts`](src/thrash.ts) | 按 agent 的文件回退与同一失败检测 |
| [`src/progress.ts`](src/progress.ts) | 按 agent 的失败命令、缺失产物与停滞状态 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从工具 waterfall（瀑布式事件）逐步进入穷尽式配置与 guard 组映射。

- [工具子系统参考](../../../docs/subsystems/tools.zh.md)——本 guard 消费的 `tools/execute` waterfall、`additionalContexts` 与决策形态。
- [生成配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-repeat-tool-reminder)——每个受支持配置字段及其源声明。
- [guard 组映射](../README.zh.md)——同组的 guard 包与循环卫生家族。

-----

<a id="model-experience"></a>
## 模型体验

### 首个阈值的上下文消息

#### 模型看到什么

达到第一个配置的连续重复阈值时，对应 agent 会收到下面的提醒。不会添加工具 schema 或正常调用文本。

##### 首个阈值提醒

```markdown
You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.
```

#### Token 影响

达到阈值前为零 token。提醒会作为该 agent 的历史记录保留。

#### KV Cache 影响

仅追加；新出现的内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 后续阈值的上下文消息

#### 模型看到什么

达到后续阈值时，agent 会收到下面的详细提醒模板。受上限约束的参数预览严格以 `… (+<omitted> more chars)` 结尾。

##### 后续阈值提醒

```markdown
Repeated tool call detected:
- tool: <toolName>
- consecutive_calls: <count>
- arguments: <canonicalArguments>
The repeated calls are not making progress. Do not call this tool with these exact arguments again. Inspect the latest result and choose a different action, different arguments, or finish the task if enough evidence has been gathered.
```

#### Token 影响

每条提醒都会作为历史记录保留；`argumentsPreviewChars` 限制随数据变化的参数文本长度，而各 agent 仍使用独立计数器。

#### KV Cache 影响

仅追加；新出现的内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 抖动提醒与卡住指示

#### 模型看到什么

启用 `thrash.enabled` 后，抖动检测结果会加入下列首行之一，后接共享指导。启用 `escalate` 后，同一轮内提醒之后的检测会改为加入卡住指示。

##### 回退提醒

```markdown
Edit loop detected: <path> has returned to an earlier content state <count> times. Stop editing. State your root-cause hypothesis, then do a read-only diagnostic pass: read the complete error output and inspect the code involved before you edit again. Repeating the same change will not produce a different result.
```

##### 失败提醒

```markdown
Fix loop detected: <count> consecutive edit attempts ended with the same failure from <toolName>:
<normalized error lines>
Stop editing. State your root-cause hypothesis, then do a read-only diagnostic pass: read the complete error output and inspect the code involved before you edit again. Repeating the same change will not produce a different result.
```

##### 卡住指示

```markdown
You are still looping after a loop reminder, so further tool calls in this turn are refused. Do not call any tool. Reply to the user now with an honest status: say that you are stuck, what you tried, the error or behavior that persists, your root-cause hypothesis, and what information or decision you need to continue.
```

#### Token 影响

选项关闭或未检测到时为零 token。规范化错误行上限为 400 字符。

#### KV Cache 影响

仅追加；新出现的内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 恢复提示与停滞提醒

#### 模型看到什么

启用 `recovery.enabled` 后，缺失产物的错误会在工具结果之后附加提示；被拒绝的重试以其原因作为工具错误。启用 `stall.enabled` 后，停滞提醒在下一次模型请求之前到达。

##### 缺失产物提示

```markdown
Hint: this error names a missing file, module, or command. Address that artifact first (create it, fix the path, or install the dependency), or check that the dependency exists before retrying.
```

##### 停滞提醒

```markdown
You've explored for <steps> steps without changing anything; switch to implementing and testing, or report a concrete blocker.
```

#### Token 影响

选项关闭或未检测到时为零 token；每条消息只有一两句话。

#### KV Cache 影响

仅追加；新出现的内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明 guard 何时不合适。它们是当前包约束，不是任务积压。

- **仅精确匹配检测**——规范化是深度键排序，因此近似变体（稍作修改的路径、值内多余的空白）会绕过链；在没有需求证据前，不采用模糊匹配。
- **压缩（compaction）不会重置链**——跨越压缩检查点的链会继续计数。
- **升级是可选的且限于本轮**——未启用 `escalate` 时 guard 只提供建议；启用后拒绝持续到本轮结束，卡住报告由模型撰写，因此改为调用工具的模型会得到一个没有最终消息的 blocked 轮次。
- **抖动检测只覆盖 `path`/`after` 值**——`apply_patch` 与 `str_replace_editor` 的结果不携带文件内容，因此看不到它们的回退；失败签名是基于行的启发式，可能合并或拆分不同的失败。
- **subagent 之间不共享链**——链始终按 agent 隔离；父 agent 与其 subagent 重复相同调用也绝不合并。
- **合理的幂等轮询超过阈值后仍会收到提醒**，除非其工具列在 `restartCountAfter` 中——可通过 `thresholds`／`exclude`／`restartCountAfter` 配置释放压力。
- **`restartCountAfter` 只匹配工具名**——列出 `job_output` 也会停止对重复非阻塞读取（未设置 `wait`）的提醒，jobs 提示词已劝阻这种用法。
- **超过最高阈值后链不再提醒**——提醒只在精确达到所配置的次数时触发，超过后不会继续发送。
- **恢复与停滞规则是启发式的**——命令的身份是工具加空白规范化后的 `command` 文本，因此从另一个工作目录重试也会被拒绝；任何成功的不同命令（包括只读命令）都会重新允许重试；停滞计数把自上一条用户消息以来未见过的每条命令都当作进展。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是维护者的工作上下文：开放问题与尚未决定的探索方向。它明确不具权威性——已交付的行为、限制与既定理由以上文、包代码和相关 Agent Note 为准。

[repeat-tool-guard Agent Note](../../../.agents/notes/archived/feature/2026-07-08-repeat-tool-guard.md) 以旧包名记录了原始设计与备选方案；[改名台账](../../../.agents/notes/archived/architecture/2026-08-11-repository-naming-contract-and-rename-ledger.md) 记录了改名为 `repeat-tool-reminder` 及其原因。

</details>
