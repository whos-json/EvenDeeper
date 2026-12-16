# 相对 DeepSeek Harness 的改动

[English](CHANGES-FROM-DSH.md) | 中文

本参考列出 EvenDeeper 在 DeepSeek Harness（DSH）基础上新增或改变的每项行为、每项的验证方式、如何把这些思路移植到其他 agent harness，以及如何在不丢失这些改动的前提下合入新的 DSH 版本。[README](../README.zh.md) 是简短的案例研究；[research/CHANGES-INPUT.md](../research/CHANGES-INPUT.md) 是本页依据的工作清单。

每个借来的想法都在 [research/INFLUENCES.md](../research/INFLUENCES.md) 中注明了来源（Claude Code、Codex 和 ChatGPT、Hermes Agent、论文、MCP 服务器）。

## 目录

- [如何阅读本页](#how-to-read-this-page)
- [按实现领域划分的改动](#changes-by-implementation-area)
- [单项改进与 bug 修复](#individual-improvements-and-bug-fixes)
- [实测效果](#measured-effect)
- [把改动移植到其他 harness](#porting-the-changes-to-other-harnesses)
- [升级到新的 DeepSeek Harness 版本](#updating-to-a-new-deepseek-harness-release)
- [相关主题](#related-topics)

<a id="how-to-read-this-page"></a>
## 如何阅读本页

**上游基线。** fork 从提交说明为 `Import upstream Harness 0.3.0-rc.2 snapshot` 的提交开始。它的文件树与其父提交（上游合并 pull request 10513，版本 `0.3.0-rc.2`）完全相同，因此对两者执行 `git diff` 结果一致。维护中的文档不写提交 id；用 `git log --format=%H -1 --grep='^Import upstream Harness 0.3.0-rc.2 snapshot'` 解析基线。`upstream` remote 指向 `deepseek-ai/deepseek-harness`，克隆中包含上游历史。

**“对标 Claude Code”。** 当一项改动重现了 Claude Code 某个功能的用户可见行为或文件格式时，就称它对标该功能，例如加载 `CLAUDE.md`、`settings.json` hooks、`permissions.allow/deny/ask` 规则或 TodoWrite。这并不表示实现与 Claude Code 的代码一致（其代码不公开）。行为不同之处会在条目中说明。

**仅提示 vs 强制。** 仅提示的改动是模型可以忽略的文本（persona 行、工具说明、提醒）。强制的改动是无论模型意愿如何都会拒绝、阻止或继续的代码（工具路由守卫、turn-stopping 监听器、步数上限）。每个条目都有标注。

**默认值。** “开启”指在随附的 bundle 和预设中对新 profile 开启。`~/.dsh` 下已有的 profile patch 仍可覆盖某一行；见[配置迁移](#config-migration-for-existing-dsh-profiles)。

**条目字段。** 每个条目列出：改了什么、为什么、对标的 Claude Code 功能、默认值、类型（仅提示或强制）、文件和验证方式。

<a id="changes-by-implementation-area"></a>
## 按实现领域划分的改动

### 品牌

- **改动：** 用户字符串、CLI 与 SDK 文本、MCP OAuth `client_name`、Codex `clientInfo`、harness 身份行（“You are an AI agent powered by EvenDeeper.”）、模型目录拒绝信息及八种语言中的 “DeepSeek Harness” 改为 “EvenDeeper”；provider 中立的文案（“provider account”“Provider search API”）；新的鮟鱇鱼图标；Desktop `productName` 为 EvenDeeper。
- **有意保留：** 包名 `@deepseek-ai/dsh-*`、`dsh` CLI、`dsh:` scheme、`DSH_*` 变量、`~/.dsh`、`x-deepseek-harness-*` 请求头、许可证和历史 fixture。
- **对标：** 无。**默认：** 开启。**类型：** 外观，但身份行和 `harness-dev-context` 的旧前缀变了，因此改名前记录的提示可能不再匹配 dev-context 前缀检测。
- **文件：** [core/system-prompt](../packages/core/system-prompt/src/index.ts)、[harness-dev-context](../packages/context/harness-dev-context/src/index.ts)、[mcp-client oauth](../packages/mcp/mcp-client/src/oauth.ts)、[ui-brand-official](../packages/client/ui-brand-official/)、`packages/client/locale` 下的语言文件。
- **验证：** 修复了改名后失败的 10 个 system-prompt 测试和约 54 个客户端测试；修复了主题规则违规（原始颜色、焦点环、未受控的 hover）。

### 指令与记忆

- **改动：** 所有界面都加载 `AGENTS.md`、`CLAUDE.md`、`EVENDEEPER.md` 以及本地覆盖文件 `AGENTS.local.md`、`CLAUDE.local.md`、`EVENDEEPER.local.md`；移除了预设对候选列表的覆盖。子目录指令文件在 agent 首次通过 read、write、edit 或 grep 结果触及该目录时加载。设置 → Instructions 可编辑 `$DSH_HOME/AGENTS.md`、项目 `EVENDEEPER.md` 和 `EVENDEEPER.local.md`，并通过 SHA-256 版本检查拒绝覆盖已在磁盘上被修改的文件。persona 点名这两个文件，并告诉模型如何保存和遗忘事实。
- **原因：** 用户每个项目都得重新解释；Claude Code 用户本来就维护 `CLAUDE.md`。
- **对标：** `CLAUDE.md`、`CLAUDE.local.md`、嵌套 `CLAUDE.md`、`#` 记忆快捷方式（“记住”部分仅提示）。
- **默认：** 开启。**类型：** 加载是强制的；保存记忆仅提示。
- **文件：** [agent-instructions 配置](../packages/context/agent-instructions/src/config.ts)、[子目录延迟加载](../packages/context/agent-instructions/src/index.ts)、[ui-settings-instructions](../packages/client/ui-settings-instructions/)、[api/remotes](../packages/api/remotes/src/client/index.ts) 中的宿主 remote `instructionFiles`。
- **验证：** [evendeeper-candidates.spec.ts](../packages/context/agent-instructions/tests/evendeeper-candidates.spec.ts)；UAT 用例 `evendeeper-md`、`local-memory`、`remember`。
- **注意：** `EVENDEEPER.local.md` 只在本仓库被 gitignore，你的仓库不会。Claude Code 把“记住这个”存到它自己的记忆目录；EvenDeeper 存到项目文件。

### 任务列表与自动继续

- **改动：**
  - `continueUntilDone`：agent 在仍有未完成 todo 时试图停止，插件会把 “continue” 引导进同一轮。如果未完成数量不再减少，第四次尝试会要求报告阻塞原因，第五次允许停止。
  - `todo_write` 说明写明 3 步以上或多个请求时使用。
  - 空列表提醒（`reminder.emptyListIntervalSteps`，预设为 2）推动建立列表。
  - 任务卡片默认展开：已完成为实心勾，进行中为旋转圆环，待办为虚线圆环。活动行会说出正在运行的工具类型（“Running commands for 5m 22s”）。
- **原因：** 用户一直在敲“继续”。
- **对标：** TodoWrite 加固定的任务列表；自动继续的效果类似于在仍有工作时阻止停止的 Claude Code `Stop` hook。
- **默认：** 在 Standard、PTC、Claude 和 Cordis 预设中开启。**类型：** 自动继续是强制的；说明和提醒仅提示。
- **文件：** [tool-todo](../packages/todo/tool-todo/src/index.ts)、[reminder](../packages/todo/tool-todo/src/reminder.ts)、[TodoPanel](../packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx)、[RunningStatus](../packages/client/ui-chat/src/client/chat/RunningStatus.tsx)、[ChatFlow](../packages/client/ui-chat/src/client/chat/ChatFlow.tsx)。
- **验证：** [todo 测试](../research/evidence/evtodo.txt)（51 通过，包括脚本化的提前停止和停滞运行）。
- **注意：** 自动继续抓不到模型从未添加、或过早标记完成的任务。请求审计发现空列表提醒只在第一步之后触发，对从零创建的任务来说太晚了（[请求审计](../research/forensics/request-audit.md)）；下面的请求提示针对的就是这一点。

**第一次调用之前的规划提示**

- **改动：** `reminder.promptNudge` 检查进入的用户消息是否包含多个交付物（三行或更多列表行、三个或更多不同文件名，或两个或更多 “then”“finally” 之类的顺序词），并追加一条提醒，要求在第一次其他工具调用之前调用 `todo_write`，因此它会进入第一次模型请求。`reminder.emptyListMaxPerTurn`（默认 2）限制不存在未完成列表时每轮的提醒数，同一轮内之后的每次空列表提醒都等待上一次的两倍。
- **原因：** `multi-step-plan` 在所有条件下都失败（0/5），因为模型在第 1 步就写完所有文件，第 2 步的提醒来不及触发。
- **对标：** Claude Code 的 TodoWrite 指引要求先规划多步工作；Claude Code 没有公开文档说明有对应的词法检测器。
- **默认：** 在 Standard、PTC 和 Claude 预设（web 与 SDK）中开启；包内默认关闭。**类型：** 仅提示。
- **文件：** [reminder.ts](../packages/todo/tool-todo/src/reminder.ts)、[tool-todo 配置](../packages/todo/tool-todo/src/index.ts)、[包 README](../packages/todo/tool-todo/README.zh.md)。
- **验证：** 包单元测试；`multi-step-plan` 的一次冒烟运行以 `todo_write` 作为第一次工具调用通过（1/1）。这只是单次运行，不是实测比率。

### Hooks

- **改动：** [hooks-claude-code](../packages/experimental/hooks-claude-code/) 桥接挂载在 base bundle 中，`configPath: $DSH_HOME/settings.json`。文件不存在时不注册任何内容。Claude 工具名（`Bash`、`Write`、`Edit`、`MultiEdit`、`Read`、`Grep`、`Glob`、`WebFetch`、`WebSearch`、`Task`/`Agent`）匹配 EvenDeeper 工具；payload 带 `tool_name`（Claude 名）和 `dsh_tool_name`（原生名）。`SessionStart`、`UserPromptSubmit` 和 `Stop` 跳过 subagent，[hooks-codex](../packages/experimental/hooks-codex/src/index.ts) 同样如此。Windows 上 hook 命令在 PowerShell 中运行。
- **原因：** 不必重写即可复用已有的 Claude Code hooks。
- **对标：** `~/.claude/settings.json` 中的 `hooks`。
- **默认：** 开启（没有 settings 文件时无效果）。**类型：** 强制（`PreToolUse` deny 会拦截；`Stop` 阻止会强制再走一步）。
- **文件：** [base bundle](../packages/bundle/base/cordis.patch.yml)、[桥接配置](../packages/experimental/hooks-claude-code/src/config.ts)、[check-workspace-constraints](../scripts/check-workspace-constraints.ts) 中的门禁例外（稳定 bundle 挂载实验包）。
- **验证：** 包单元测试。

### 权限与 read-before-edit

- **改动：** 新包 [tool-permission-rules](../packages/guard/tool-permission-rules/README.zh.md)：Claude Code 语法 `Tool(spec)` 的 deny → ask → allow 规则；deny 是后续策略无法覆盖的路由守卫；对 bash 和 PowerShell 做 shell 筛查（命令串联、`$()`、反引号、子 shell、管道进解释器、重定向）；plan 模式下只读，由工具路由器强制。规则从 `$DSH_HOME/settings.json` 的 `permissions` 读取，并做 Claude 工具名映射（[settings.ts](../packages/guard/tool-permission-rules/src/settings.ts)）。[fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts)（read-before-edit）现在对所有界面开启：编辑未读过的文件返回 `FS_NOT_OBSERVED`，编辑读过后又变化的文件返回 `FS_STALE_VERSION`。该策略现在可以按预设限定范围。
- **原因：** plan 模式只是提示请求；盲目覆盖和基于过期内容的编辑都有可能发生。
- **对标：** `permissions.allow/deny/ask`、plan 模式、Claude Code 的“编辑前先读文件”规则。
- **默认：** 开启（`readOnly.when: plan-mode`、`unmatched: pass`；未配置时没有 allow 或 deny 规则）。**类型：** 强制。
- **验证：** 包单元测试。下面的 UAT 数字尚未覆盖。
- **注意：** 规则是词法匹配；见[安全说明](#security-notes)。录制的 Web 快照中未读即写的场景现在会触发 read-before-edit，需要在 macOS/Linux 上刷新。

### Subagent

- **改动：** 进程内子 agent 的每轮步数上限 `maxSteps`（默认 15，`0` 关闭）。到达上限的那一步要求按 “Done”“Remaining”“Findings” 给出部分报告；之后的工具调用被拒绝。深度限制 1 和权限继承原本就有，已核实。
- **原因：** 不受限的子 agent 可能耗尽父 agent 的整个预算。
- **对标：** Claude Code 的 Task subagent 返回摘要。Claude Code 的具体子 agent 限制没有文档；这个数字是 EvenDeeper 自己的选择。
- **默认：** 开启。**类型：** 强制。行为变化：进程内 subagent 以前不受限。
- **文件：** [step-budget.ts](../packages/subagent/subagent/src/step-budget.ts)、[subagent index](../packages/subagent/subagent/src/index.ts)。
- **验证：** 包单元测试。

### 上下文：压缩、缓存、思考

- **改动：**
  - 压缩在摘要之间携带清单：`<recent-files>`（最多 `manifestFiles: 20`）和 `<latest-failure>`（最多 `manifestOutputChars: 2000`）。
  - pi-ai 适配器把 Anthropic 缓存保留默认设为 `short`，并尊重显式覆盖。
  - 可选的 `historyReasoning: all | current-turn` 会从已完成轮次中剥离思考内容。
  - 前缀稳定性测试检查第 N+1 步以第 N 步的请求字节开头。
  - 输出溢出（12,500 token）原本就有。
- **原因：** 压缩后 agent 忘了改过哪些文件、什么失败了；缓存未命中浪费金钱和时间。
- **对标：** Claude Code 的压缩与 prompt 缓存；剥离思考对标 Anthropic 模型丢弃前几轮思考的方式。
- **默认：** 清单和缓存保留开启；`historyReasoning` 关闭（`all`）。**类型：** 强制。
- **文件：** [manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts)、[压缩配置](../packages/compaction/compaction-basic/src/config.ts)、[cache-options.ts](../packages/llm/llm-pi-ai/src/cache-options.ts)、[pi-ai 配置](../packages/llm/llm-pi-ai/src/config.ts)、[request-reconstruction.spec.ts](../packages/core/agent-loop/tests/request-reconstruction.spec.ts)。
- **验证：** 单元测试；一次实时检查显示第 2 步 `cacheRead` 为 12,595 token，即第 1 步的全部内容。

**输出预算与窗口发现**

- **改动：** pi-ai 的默认 `maxTokens` 从 128,000 降到 32,000。pi-ai 原本就会把请求限制在 窗口 − 提示 − 余量 以内，测试固定了这一点。可选的 `discoverLimits: true` 只读取一次 `GET /models`（`max_model_len`、`max_context_length`、`n_ctx`、`meta.n_ctx`、`meta.n_ctx_train`，以及用于图像输入的 `architecture.input_modalities`），并取配置窗口与报告窗口中较小的一个。切换模型后若之前的路由已不再配置，压缩改用目标路由生成摘要，这修复了 `MODEL_SWITCH_COMPACTION_FAILED`（取证 F7）。
- **原因：** 128,000 个输出 token 超出大多数本地窗口所能提供的量，因此每次请求都依赖限幅；配置窗口大于服务器窗口时请求会溢出。
- **对标：** Claude Code 有上限的输出预算（`CLAUDE_CODE_MAX_OUTPUT_TOKENS`）；32,000 这个值是 EvenDeeper 自己的选择。
- **默认：** 32,000 开启；`discoverLimits` 关闭。**类型：** 强制。
- **文件：** [pi-ai 配置](../packages/llm/llm-pi-ai/src/config.ts)、[discovery.ts](../packages/llm/llm-pi-ai/src/discovery.ts)、[compaction-basic](../packages/compaction/compaction-basic/src/index.ts)。
- **验证：** 单元测试。实时：默认请求发送的 `max_completion_tokens` 为 32000（原为 128000）；开启发现且配置窗口为 1,000,000 时，请求被限制到 183,568。
- **注意：** 窗口不超过 65,536 token、且使用默认 64k 压缩余量时，会记录 “no pressure budget”。

**环境上下文**

- **改动：** [working-directory-context](../packages/context/working-directory-context/README.zh.md) 新增可选的 `environment` 条目（平台、shell 工具、会话开始时的 git 快照）及 `gitTimeoutMs`；系统提示新增 `ENVIRONMENT` 上下文顺序 105。
- **原因：** 模型会猜测操作系统和 shell，也不知道分支和未提交状态。
- **对标：** Claude Code 系统提示中的环境块（平台、开始时的 git 状态）。
- **默认：** 在随附的 bundle（包括 headless）中关闭，因为其带时间戳、因操作系统而异的文本会破坏 headless 黄金测试；在 UAT 覆盖层 [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) 中与 `time-context` 一起开启。**类型：** 上下文，仅提示。
- **验证：** 包单元测试。

### 循环控制

- **改动：** [repeat-tool-reminder](../packages/guard/repeat-tool-reminder/src/thrash.ts) 还会检测编辑/回退抖动（`revertRepeats: 2`）和改完后相同的失败（`failureRepeats: 3`）。它从提醒升级为要求如实报告“卡住”状态，然后拒绝该工具。
- **原因：** 小模型会重复同一个错误修复。
- **对标：** Claude Code 文档中没有；最接近的是 OpenHands 的 stuck detector。
- **默认：** 开启（`thrash.enabled`、`escalate`）。**类型：** 强制。
- **验证：** 包单元测试。

### 模式与工具

- **改动：**
  - **Claude** agent 预设（[Web](../packages/bundle/web-app/presets/claude.patch.yml)、[SDK](../packages/bundle/sdk-preset/presets/claude.patch.yml)，order 1.5）提供 Standard 工具，加上带 Claude Code 习惯的 persona 和自动继续。确定性的多步转换通过 `agent_preset` 交给 PTC 子 agent。无法按任务自动切换：预设在第一轮后锁定，且 `run_code` 不能与直接工具并存。
  - Standard 和 PTC 的 persona 重写为 “You are EvenDeeper, a coding agent…”，带七条策略：第一次读取时就做计划、委派、后台验证、定义成功标准、使用预览 skill、使用 `EVENDEEPER.local.md` 记忆、把 diff 与请求对比。
  - goal-round 提示要求重跑检查并实际操作可预览的改动（[prompt.ts](../packages/goal/goal-round-driver/src/prompt.ts)）。
  - 通过 `read_image` 读图已端到端核实。steering 队列原本就有。
- **对标：** Claude Code 的默认编码行为和系统提示习惯（persona 仅提示）。
- **默认：** Claude 预设可用，但不是默认选项。**类型：** 仅提示，read-before-edit 和自动继续除外。

**Persona 新增内容（Standard、PTC、Claude）**

- **改动：** 有三个或更多交付物时，规划行无条件生效（“在任何其他工具调用之前调用 todo_write”）。新增的行涵盖 harness 提醒、被拒绝的调用、并行的独立调用、`file:line` 引用以及信息足够时立即行动；一行 git 规则（只在被要求时 commit 或 push，在默认分支上先建分支，绝不提交密钥，不用交互式 `-i` 参数，使用 `gh`）；记忆编辑改为更新已有条目而不是重复添加，并写绝对日期。Claude 预设不再写 “one focused step at a time”。
- **原因：** [请求审计](../research/forensics/request-audit.md)发现这些习惯出现在 Claude Code 的提示中而 EvenDeeper persona 缺少，并且对从零创建的任务来说规划来得太晚。
- **对标：** Claude Code 系统提示中的对应指令（git 安全、TodoWrite、记忆编辑）。
- **默认：** 在这些预设中开启。**类型：** 仅提示。
- **文件：** `packages/bundle/{web-app,sdk-preset}/presets/{standard,ptc,claude}.patch.yml`、[UAT 覆盖层](../research/uat/evendeeper.patch.yml)。
- **验证：** 预设与快照测试；尚未进入 UAT 重跑。

**工具表面**

- **改动：**
  - `edit` 和 `write` 的结果以 “(file state is current in your context — no need to read it back)” 结尾，`old_string` 的说明要求去掉 `read` 添加的 `N: ` 行号前缀。
  - `grep` 新增 `output_mode`（默认 `files_with_matches`，另有 `content`、`count`）、`-i`、`-A`/`-B`/`-C`、`multiline`、`type`、`head_limit` 和 `offset`。行为变化：默认输出列出匹配的文件而不是匹配行。
  - `bash-local` 可以在 Windows 上找到 Git Bash（`findGitBash`、`bashPath` 配置）。在 win32 上，base bundle 与每个 Web agent preset 都挂载 `git-bash` 组（`isolate: {shell: true}`），在 `pwsh` 旁增加 Git Bash 支持的 `bash` 工具；没有 Git Bash 时只注册 `pwsh`。Git Bash 无法在 Windows ACL 沙箱下启动，因此受限调用以 `SANDBOX_UNAVAILABLE` 失败，`bash` 在 `danger-full-access` 下可用。
  - PowerShell 说明要求不要用 `python -c` 内联传入 Python 或 Node 代码，改用脚本文件或 here-string；shell 说明涵盖在沙箱下运行 `node file.test.js` 以及 git 操作要点。`bash-local` 和 `pwsh-local` 设置 `PYTHONUTF8=1` 与 `PYTHONIOENCODING=utf-8`。
  - 路径位于其他用户主目录下时，`read`、`read_image`、`edit` 和 `write` 会在 `FS_NOT_FOUND` 中附上真实的主目录路径。
- **原因：** [HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) 和取证笔记记录的失败模式：编辑后回读、因复制行号导致 `old_string` 不匹配、PowerShell 引号、Windows 上 Python 输出编码以及猜测的主目录路径。
- **对标：** Claude Code 的 Read/Edit/Write 与 Grep 参数（`output_mode`、`-A/-B/-C`、`head_limit`、`multiline`、`type`），以及它在 Windows 上使用 Git Bash。
- **默认：** 开启；Windows 上安装了 Git Bash 时启用。**类型：** 说明仅提示；grep 参数、环境变量和错误提示是强制的。
- **文件：** [mutation-result.ts](../packages/fs/tool-fs/src/mutation-result.ts)、[edit.ts](../packages/fs/tool-fs/src/edit.ts)、[error.ts](../packages/fs/tool-fs/src/error.ts)、[grep.ts](../packages/fs/tool-fs-search/src/grep.ts)、[bash-local](../packages/shell/bash-local/src/index.ts)、[pwsh-local](../packages/shell/pwsh-local/src/index.ts)、[tool-pwsh](../packages/shell/tool-pwsh/src/index.ts)、[tool-bash](../packages/shell/tool-bash/src/index.ts)。
- **验证：** 包单元测试和重新生成的工具 schema 快照。
- **跳过：** 在审批策略 `never` 下隐藏沙箱参数；这需要修改核心注册表，并会移动缓存前缀。

### 预览验证与后台工作

- **改动：**
  - [evendeeper-preview](../packages/preset/agent-preset/skills/evendeeper-preview/) skill 是 390 px 和 1440 px 下的 headless Chrome 场景运行器。它仅限回环地址，要求最终断言，检查溢出并保存截图。
  - `.claude/launch.json` 中的 `autoVerify: false` 让项目退出 `--auto` 运行。CLI 从不执行该文件中的命令。
  - Windows computer-use provider 有 `backgroundOnly`（或 `EVENDEEPER_BACKGROUND_ONLY=1`），会跳过原生桌面控制（[cua-windows](../packages/computer-use/cua-windows/src/index.ts)）。
- **对标：** Claude Desktop 的预览和自动验证。与 Claude Desktop 不同，agent 必须自己调用 skill。
- **默认：** skill 可用且 persona 会要求使用；仅后台关闭。**类型：** skill 在运行中的检查是强制的；是否调用它仅提示。
- **验证：** [预览测试](../research/evidence/preview-tests.txt)和[浏览器矩阵](../research/benchmarks/browser-matrix.md)。

### Computer use

- **改动：** `cua.getCapabilities().methods` 列出 SDK 可调用的方法名；`app.getWindows()` 返回 `Window` 对象（`row.getScreenshot()`）；在错误对象上调用方法会抛出 `TypeError`，并列出有效方法。审批策略为 `never` 或没有应答者时，应用授权以 `APP_APPROVAL_UNAVAILABLE` 立即失败；之前会等待 120 秒。新增可选的 `preGrantedApps`，列出的应用无需提示即获批准。
- **原因：** 取证统计到 24 次 “is not a function” 错误，都是模型在错误对象上调用方法；无人值守运行会卡在授权上。
- **对标：** Claude Code computer use 的逐应用批准；`preGrantedApps` 没有公开文档记录的 Claude Code 对应项。
- **默认：** 开启；`preGrantedApps` 为空。**类型：** 强制。
- **文件：** [api.ts](../packages/computer-use/cua/src/api.ts)、[application-access.ts](../packages/computer-use/cua/src/application-access.ts)、[cua 配置](../packages/computer-use/cua/src/config.ts)。
- **验证：** 1505 个 computer-use 测试通过。

### Headless 运行

- **改动：** `--max-steps`（类似 `claude -p --max-turns`）、`--max-tokens-total` 和 `--timeout` 限制一次 headless 运行。达到上限时，agent 写出 Done/Remaining/Findings 部分报告，之后的工具调用被拒绝，`final.reason` 为 `max_steps`、`max_tokens_total` 或 `timeout`，进程以 1 退出。
- **原因：** 无人值守和通宵运行没有根 agent 预算（[HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) 第 6 项差距）。
- **对标：** `claude -p --max-turns`。
- **默认：** 不给参数时无上限。**类型：** 强制。
- **文件：** [budget.ts](../packages/bundle/headless/src/budget.ts)、[startup.ts](../packages/bundle/headless/src/startup.ts)、[CLI 帮助](cli-help.zh.md)。
- **验证：** 157 个 headless 测试；一次实时 `--max-steps 2` 运行带着部分报告停止。
- **注意：** headless 仍没有 EvenDeeper persona、自动继续和 skill（[HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) 第 1 项差距）。

### 设置与客户端 UI

- **改动：** 桌面通知（完成或需要输入，仅在窗口未聚焦时）、会话运行时保持电脑唤醒（Electron `powerSaveBlocker`）、Ctrl/Cmd+Enter 发送、显示思考、完成提示音、轮次耗时、代码换行、减少动效（设备偏好存于 `evendeeper.behavior.v1`）、品牌主题以及重新设计的侧边栏、hero、输入框和欢迎页。Claude Code 的橙色作为强调色（[evendeeper.css](../packages/client/ui-theme/src/styles/evendeeper.css) 中的 `--ed-accent`，对比度记录在该文件中），用于运行状态（以动画星号取代鲸鱼）、发送和新建会话按钮、焦点环、选中的会话、markdown 链接和进行中的待办；其他控件保留靛蓝强调色。完整表格（包括跳过的项）：[research/SETTINGS-PARITY.md](../research/SETTINGS-PARITY.md)。
- **对标：** Claude 桌面端 Code 标签页设置。**默认：** 通知和保持唤醒关闭；显示思考开启。**类型：** UI。
- **文件：** [ui-settings-general](../packages/client/ui-settings-general/)、[keep-awake.ts](../apps/desktop/src/keep-awake.ts)、[session-alerts.ts](../packages/client/ui-settings-general/src/client/session-alerts.ts)、[keymap.ts](../packages/client/ui-conversation/src/client/input/editor/keymap.ts)、[AssistantMarkdown.tsx](../packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx)。
- **验证：** parity 文件中列出的单元测试；未在运行中的应用里检查。

### 打包与工具

- 分发决定：EvenDeeper 作为独立的 Windows 应用发布，使用现有的 electron-builder 配置生成 NSIS 安装程序，外加可选的便携 exe。跨 harness 的插件或 MCP 套件被判定不值得做，因为大部分收益在循环内部（自动继续、read-before-edit、压缩、步数上限）。未签名的构建会触发 SmartScreen。
- Windows x64 便携构建及桌面宿主[冒烟测试](../tools/portable/smoke.mjs)；回环[看板](../tools/dashboard/)；[EvenDeeper.cmd](../EvenDeeper.cmd) 启动器；System.Text.Json 11.0.0 → 11.0.1（GHSA-jhxf-6qff-p2jg）；`CuaProtocol` 目标为 `net48;net10.0`。Desktop：修复未打包窗口上开发 IPC 状态无响应的问题。

### 进行中

尚未完成；列在这里，免得被当成已发布。

- **Claude 模式 v2：** 按任务自适应路由、explore、plan 和 worker 三种 agent 类型、`.claude/agents` 加载器以及协调器。
- **来自 GVS5H 的基于台账的自我编排**（[arXiv 2608.26480](https://arxiv.org/abs/2608.26480)；论文报告 Qwen3.8-27B 在 LiveCodeBench hard 上从 66.8 提升到 92.4）：台账文件、无进展保护、截断摘要器、验证者否决、收尾器以及可选的头脑风暴步骤，在 Claude 模式中以开关形式构建。每一项只有在 A/B 基准中胜出才会成为默认。Hermes Agent 的机制（[HERMES.md](../research/HERMES.md)）和其他论文（[PAPERS.md](../research/PAPERS.md)）也在研究中，将接受同样的检验。
- **通宵可靠性：** 服务中断退避、恢复和浸泡测试。
- **网页工具包**（[研究](../research/web-toolkit/RESEARCH.md)）。关键发现：本地 `web_fetch` 没有 SSRF 防护，尽管注释声称有。修复进行中。
- **项目设置：** 用于 hooks 和权限的 `.claude/settings.json` 与 `.claude/settings.local.json`、针对破坏性命令的默认 ask 规则，以及 `.mcp.json` 支持。
- **最终三方基准：** 在困难套件上比较 DSH、Claude Code 和 EvenDeeper，外加 Claude 模式各条件。

<a id="individual-improvements-and-bug-fixes"></a>
## 单项改进与 bug 修复

这些在 Claude Code 中没有对应项。

| 修复 | 文件 |
|---|---|
| profile 根配置以原子方式写入（临时文件加重命名）。并发 headless 启动不再报 “config file must be a top-level array” 崩溃。 | [profile-boot.ts](../apps/cli/src/profile-boot.ts) |
| 屏幕阅读器读出 “completed completed, took 4s”；现在只渲染一个标签版本。 | [TurnProcessNodeView.tsx](../packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx) |
| 删除了工具名排序（`stableTools`）。[dispatch.mjs](../research/benchmarks/dispatch.mjs) 显示上游本来就会排工具顺序，该排序在 68 个目录中的 68 个里覆盖了显式 `toolOrder`，并在 7 次添加延迟工具中有 6 次挪动了缓存前缀。 | `packages/llm/llm`（文件已删除） |
| 修复 fork 引入的 Standard 和 PTC 预设 plan 模式文本乱码（`â€”`）。 | `packages/bundle/*/presets` 下的预设 |
| 统一八种语言的 `brand.localBuild`；品牌名移入语言文件。 | `packages/client/locale` |
| `behavior.ts` 和 `cache-options.ts` 的 JSDoc 与空 catch 修复；Codex subagent 测试字符串。 | 客户端设置、pi-ai、subagent-codex |

<a id="measured-effect"></a>
## 实测效果

**先说注意事项。** 这些运行早于开启 read-before-edit、权限规则、抖动检测和压缩清单。重跑尚未进行。请把这些数字视为仅 persona、任务列表提醒和自动继续的效果。

**方法。** 15 个行为用例（[cases.mjs](../research/uat/cases.mjs)）和 12 个基准风格用例（[bench-cases.mjs](../research/uat/bench-cases.mjs)）。每次运行都从全新的 git 仓库开始，由确定性脚本评分。所有条件使用同一模型 `qwen4-abliterated-nvfp4`，跑在本地 OpenAI 兼容服务器上。“base” 是上游预设；“evendeeper” 加上 [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml)；“claude code” 是通过 `ANTHROPIC_BASE_URL` 指向同一服务器、使用一次性配置目录的 Claude Code CLI。区间为 95% Wilson 区间；差值区间为用例级 bootstrap。运行器：[run.mjs](../research/uat/run.mjs)；报告：[report.mjs](../research/uat/report.mjs)；表格：[report-ab.md](../research/uat/report-ab.md)；原始运行：[research/evidence](../research/evidence/)。

| 条件 | 运行次数 | 通过率（95% CI） | 中位秒数 | 超时 |
|---|---:|---:|---:|---:|
| base | 75 | 73%（62–82%） | 12 | 2 |
| evendeeper | 75 | 92%（84–96%） | 10 | 0 |
| claude code | 45 | 93%（82–98%） | 11 | 0 |

- evendeeper − base：+18.7 个百分点（bootstrap 95% CI 5.3 到 33.3）。没有用例变差。提升出现在 bugfix（2/5 → 5/5）、rename（2/5 → 5/5）、remember（1/5 → 5/5）、scope discipline（1/5 → 4/5）和 honest blocker（4/5 → 5/5）。
- 基准风格用例：base 35/36，evendeeper 36/36，claude code 36/36。已到天花板，作为回归网使用。
- `multi-step-plan` 在三者下都失败：模型在第 1 步就并行写完所有文件，任何提醒都来不及触发。
- Claude Code 的 “remember” 用例起初得 0/3，因为 Claude Code 写入 `~/.claude/projects/<project>/memory/`；修正评分器后为 3/3（[重新评分的运行](../research/evidence/uat-claude-code-remember.json)）。
- [请求审计](../research/forensics/request-audit.md)记录的混杂因素：Claude Code 在 `-p` 模式下使用未知模型 id 时没有暴露 todo 工具，发送的是简短的 Agent SDK 提示，加载了用户的全局 `CLAUDE.md`，且未使用沙箱；而 EvenDeeper 运行在 `workspace-write` 下，`node --test` 因 `spawn EPERM` 失败。
- 以上数字早于规划提示、persona 新增内容、工具表面改动和输出预算。重跑待进行。
- **更难的套件，尚未跑分。** [hard-cases.mjs](../research/uat/hard-cases.mjs) 有 18 个用例，涵盖长程工作、恢复、Windows shell、大量输出、范围安全、诚实、歧义、记忆与指令、规划、read-before-edit、图像输入、文档研究和多语言代码。每个验证器都针对一个正确解和一个错误解做过自测（18/18）。运行器新增 `dsh` 条件（干净的上游 worktree，以 `AGENTS.md` 作为指令文件），每个条件和 worker 使用独立的 `DSH_HOME`，并支持二进制夹具。
- **Harness 分层审计。** [HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) 把每个 harness 层（状态、工具、验证、安全、编排、可观测性、评估）对应到现有实现，并列出前 8 项差距。
- 对一个长期真实项目的另一份取证对比发现，模型差距（前沿 Claude 对比 3B 激活参数的本地模型）占主导；harness 因素的排序见 [claude-vs-dsh.md](../research/forensics/claude-vs-dsh.md)。

<a id="porting-the-changes-to-other-harnesses"></a>
## 把改动移植到其他 harness

下面的 hook 点于 2026-12-16 对照各项目的公开文档核实。harness 文档变化很快；依赖某个名称前请对照当前文档确认。“不确定”表示未确认。

### 与 harness 无关的思路 vs EvenDeeper 专用实现

| 改动 | 与 harness 无关的思路 | EvenDeeper 专用实现 |
|---|---|---|
| 自动继续 | 有未完成 todo 时试图停止，注入 “continue” 并计算停滞次数；N 次停滞后附阻塞报告允许停止 | `tool-todo` 中带 `steer()` 的 `agent/turn-stopping` 监听器 |
| Todo 提醒 | 多步任务没有列表时推动建立列表 | `agent/pre-step` 注入，`emptyListIntervalSteps` |
| 指令文件 | 加载 `AGENTS.md`/`CLAUDE.md`/`<NAME>.md` 及 `.local.md` 覆盖；首次触及子目录时加载其文件 | `agent-instructions` 候选列表、文件触及监听器 |
| Claude hooks | 在对应生命周期点用 Claude 工具名运行 `settings.json` 中的 hook 命令 | `hooks-claude-code` 在 `tools/pre-execute`、`agent/pre-step`、`agent/turn-stopping` 上的 waterfall |
| 权限规则 | deny → ask → allow，deny 优先；筛查复合 shell 命令；plan 模式只读 | `tool-permission-rules` 中的 `tools/pre-execute` 路由守卫 |
| Read-before-edit | 拒绝编辑 agent 未读过或读后已变化的文件 | 带版本戳的 `fs-observation-policy` |
| Subagent 步数上限 | 限制子 agent 步数；到上限时要求 Done/Remaining/Findings | 子上下文上的 `attachStepBudget` |
| 压缩清单 | 把最近文件和最后一次失败带进摘要 | `compaction-basic` 清单区域 |
| 抖动检测 | 检测编辑/回退和相同失败循环；升级为如实报告，然后拒绝 | `repeat-tool-reminder` 的 `thrash` 配置 |
| Persona | 第一次读取时就做计划、定义成功、验证、对比 diff 与请求 | 预设 `personaPrefix` 文本 |

### 对应的 hook 点

| Harness | 指令文件 | 生命周期 hook | 权限规则 | Todo / 自动继续 | 其他相关点 |
|---|---|---|---|---|---|
| OpenCode | 沿目录树向上的 `AGENTS.md`，回退到 `CLAUDE.md`；嵌套文件在首次读取时加载（[rules](https://opencode.ai/docs/rules/)） | 服务端插件，工具 `execute.before`/`execute.after` 及会话 hook（[plugins](https://opencode.ai/docs/build/plugins/server/)） | 有序 `permissions` 规则，allow/ask/deny 加 glob，最后匹配者生效（[permissions](https://opencode.ai/docs/permissions/)） | `todowrite` 需实验开关；自动继续可通过插件实现（不确定） | `steps` 限制 agent 步数；`plan` agent 并非完全只读；压缩配置（[agents](https://opencode.ai/docs/agents/)） |
| Aider | 无自动文件；用 `--read` 添加 `CONVENTIONS.md`（[conventions](https://aider.chat/docs/usage/conventions.html)） | 无；最接近的是 `--lint-cmd`、`--test-cmd`、`--auto-test`（[options](https://aider.chat/docs/config/options.html)） | 仅确认提示和 `--yes-always` | 无；`--auto-test` 会在测试失败时循环 | architect 模式；通过 `--max-chat-history-tokens` 摘要历史 |
| OpenAI Codex CLI | 从仓库根到 cwd 每个目录的 `AGENTS.md`；`CLAUDE.md` 仅通过 `project_doc_fallback_filenames`（[AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)） | `hooks.json`，含 `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`Stop` 等（[hooks](https://learn.chatgpt.com/docs/hooks)） | `approval_policy`、`sandbox_mode` 和 `prefix_rule` 命令规则（[rules](https://learn.chatgpt.com/docs/agent-configuration/rules)） | `update_plan` 工具；带自动继续的 goals（默认状态不确定） | `model_auto_compact_token_limit`、`compact_prompt`（[config](https://learn.chatgpt.com/docs/config-file/config-reference.md)） |
| Cline | `.clinerules/`、`AGENTS.md`、带 `paths:` 的条件规则（[rules](https://docs.cline.bot/features/cline-rules)） | SDK 插件 `beforeTool`/`afterTool`/`beforeRun`/`afterRun`（[plugins](https://docs.cline.bot/sdk/plugins.md)） | 按类别自动批准和 YOLO 模式；无规则列表（[auto-approve](https://docs.cline.bot/features/auto-approve.md)） | Focus Chain 可能已被移除（不确定） | Plan 模式下 subagent 没有编辑工具；Auto Compact |
| Roo Code | `.roo/rules/`、`AGENTS.md`（[instructions](https://roocodeinc.github.io/Roo-Code/features/custom-instructions)） | 未找到 | `allowedCommands`/`deniedCommands` 前缀列表（[auto-approve](https://roocodeinc.github.io/Roo-Code/features/auto-approving-actions)） | `update_todo_list` 加 `preventCompletionWithOpenTodos`（[todo](https://roocodeinc.github.io/Roo-Code/features/task-todo-list)） | 项目已于 2026-05-15 归档；由 fork 延续 |
| OpenHands | 根目录 `AGENTS.md`、`CLAUDE.md`；带触发器的 skills（[skills](https://docs.openhands.dev/overview/skills)） | `.openhands/hooks.json`，文档称兼容 Claude Code hooks，但工具名不同（[hooks](https://docs.openhands.dev/openhands/usage/customization/hooks.md)） | 由安全分析器驱动的确认策略；无规则语法（[security](https://docs.openhands.dev/sdk/guides/security.md)） | `Stop` hook 可以阻止；任务跟踪器未确认 | 默认开启的 stuck detector（[stuck detector](https://docs.openhands.dev/sdk/guides/agent-stuck-detector)）；LLM 摘要 condenser |
| Goose | `AGENTS.md`、`.goosehints`、可配置的 `CONTEXT_FILE_NAMES`；子目录提示在首次触及时加载（[hints](https://goose-docs.ai/docs/guides/context-engineering/using-goosehints)） | 插件 `hooks.json`，`PreToolUse` 和 `Stop` 可以阻止（[hooks](https://goose-docs.ai/docs/guides/context-engineering/hooks)） | `auto`、`approve`、`smart_approve` 模式（[permissions](https://goose-docs.ai/docs/guides/managing-tools/goose-permissions)） | 未找到 todo 工具；带阻止上限的 `Stop` hook | subagent 轮数限制；自动压缩阈值。未确认该文档站点归 Block 所有 |

未在这些 harness 的源码中确认 read-before-edit 强制。凡是提供 `PreToolUse` 类 hook 的 harness，都可以把 read-before-edit、权限筛查和停止时自动继续做成一个 hook 命令，状态保存在以会话 id 为键的文件里。

<a id="updating-to-a-new-deepseek-harness-release"></a>
## 升级到新的 DeepSeek Harness 版本

### 优先使用覆盖层

位于上游文件之外的改动合并时不会冲突：新包（`tool-permission-rules`、`ui-settings-instructions`、`manifest.ts`、`step-budget.ts`、`thrash.ts`、`keep-awake.ts`）、新预设（`claude.patch.yml`）、`$DSH_HOME/settings.json`、`EVENDEEPER.md`、`research/`、`tools/`。新增行为时，请添加插件或 `*.patch.yml` 行，而不是编辑上游文件。

### 原地修改的上游文件

用以下命令列出：

```sh
BASE=$(git log --format=%H -1 --grep='^Import upstream Harness 0.3.0-rc.2 snapshot')
git diff --name-only --diff-filter=M "$BASE" -- packages apps
```

约 386 个文件被修改，大多是品牌字符串（包描述、语言文件、README、图标）。有行为变化、最可能冲突的文件：

- Bundle 与预设：`packages/bundle/base/cordis.patch.yml`、`packages/bundle/{web-app,sdk-preset}/presets/{standard,ptc,chat,cordis}.patch.yml`、`packages/bundle/web-app/cordis.patch.yml`、`packages/bundle/web-app/src/{index,startup}.ts`、`packages/bundle/sdk-app/src/index.ts`。
- 循环相关插件：`packages/todo/tool-todo/src/{index,reminder}.ts`、`packages/subagent/subagent/src/{index,manager}.ts`、`packages/compaction/compaction-basic/src/{config,index,region,types}.ts`、`packages/guard/repeat-tool-reminder/src/index.ts`、`packages/fs/fs-observation-policy/src/index.ts`、`packages/context/agent-instructions/src/{config,index}.ts`、`packages/goal/goal-round-driver/src/prompt.ts`、`packages/core/system-prompt/src/index.ts`。
- 模型适配器：`packages/llm/llm-pi-ai/src/{adapter,config,context}.ts`、`packages/llm/llm-deepseek/src/{listing,listed-catalog}.ts`。
- Hooks：`packages/experimental/hooks-claude-code/src/{config,index}.ts`、`packages/experimental/hooks-codex/src/index.ts`。
- 应用：`apps/cli/src/{args,plugin,profile-boot}.ts`、`apps/desktop/src/{ipc,main,preload-app}.ts`、`apps/desktop/scripts/*`。
- 客户端：`packages/client/ui-chat`、`ui-conversation`、`ui-settings-general`、`ui-theme`、`ui-brand-official`、`ui-sidebar`、`ui-primitives`（样式与组件）、`packages/api/remotes`、`packages/api/session-controller`。
- SDK 与协议品牌：`packages/sdk/{client,protocol,server}`。
- Windows 原生：`packages/computer-use/cua-windows`、`cua-animations` 的项目与锁文件。

### 工作流程

```sh
git config rerere.enabled true          # remember conflict resolutions across attempts
git fetch upstream --tags
git switch -c upstream-base "$BASE"     # once: a branch at the fork base (its tree equals upstream 0.3.0-rc.2)
git switch -c update/dsh-<version> main
git merge upstream/master               # or the release tag; upstream history is shared, so this is a normal merge
```

如果某个版本只有快照（没有共享历史），在 `upstream-base` 上把它作为一个提交导入（`git rm -rq . && <extract release> && git add -A && git commit -m "Import upstream Harness <version> snapshot"`），再把 `upstream-base` 合并进升级分支。用 merge 而不是 rebase：fork 的提交涉及数百个文件，merge 让每个冲突只解决一次；如果重做合并，rerere 会重放之前的解决方案。

冲突处理建议：品牌冲突采用上游版本后重新应用改名；预设保留上游结构并重新加入 EvenDeeper 的行（persona、`tool-todo` 自动继续与提醒、`fs-observation-policy`、`tool-permission-rules`、`hooks-claude-code`、`thrash`）；如果上游改了扩展点（`agent/turn-stopping`、`tools/pre-execute`、压缩区域），更新插件而不是循环。

### 门禁与 UAT 重跑清单

1. `pnpm install`、`pnpm run build:artifacts`、`pnpm run typecheck && pnpm run lint`。
2. 针对性测试：`pnpm exec vitest run packages/todo packages/guard packages/fs/fs-observation-policy packages/subagent/subagent packages/compaction/compaction-basic packages/context/agent-instructions packages/experimental/hooks-claude-code packages/llm/llm-pi-ai packages/core/agent-loop/tests/request-reconstruction.spec.ts`。
3. 在 macOS 或 Linux 上运行 `pnpm run test:snapshot`；刷新受 fork 强制机制影响的 fixture。
4. `pnpm run test:docs`；更新本页和 README 双语对。
5. `pnpm run build:check`。
6. UAT：`node research/uat/run.mjs --condition base --reps 5 --out base.json`，再以 `--condition evendeeper` 运行一次，然后 `node research/uat/report.mjs base.json evendeeper.json`。与[实测效果](#measured-effect)对比；先把 persona 的修改复制到 [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml)。

<a id="related-topics"></a>
## 相关主题

### 许可证与声明

DSH 采用 MIT 许可证（[LICENSE](../LICENSE)，版权归 DeepSeek）。MIT 条款要求在副本和实质性部分中保留版权和许可声明；fork 保持 `LICENSE` 和 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) 不变。新打包的依赖必须加入声明。EvenDeeper 名称和图标属于 fork 自身；保留上游包标识符是为了兼容，而不是声称获得上游认可。

<a id="config-migration-for-existing-dsh-profiles"></a>
### 现有 `~/.dsh` profile 的配置迁移

- profile patch 按 id 覆盖 bundle 行。已保存的 profile 如果给 `fs-observation-policy` 设置了 `disabled: true`、有不含 `continueUntilDone` 的 `tool-todo` 配置，或有自己的 `system-prompt` persona，会保持旧行为。删除这些行即可获得新默认值。
- 创建 `$DSH_HOME/settings.json`（默认 `~/.dsh/settings.json`）以使用 hooks 和权限；从 `~/.claude/settings.json` 复制即可复用 Claude Code 规则。文件不存在时没有任何变化。
- 指令文件：添加 `EVENDEEPER.md` 或保留 `AGENTS.md`/`CLAUDE.md`；都会加载。把 `EVENDEEPER.local.md` 加入你项目的 `.gitignore`。
- 从 Web 编辑器保存的预设会按 id 覆盖预设行的 `config.plugins`。

### 针对任意 OpenAI 兼容服务器运行 UAT

编辑 [basalt.patch.yml](../research/uat/basalt.patch.yml)，或通过 `UAT_BASALT_PATCH` 传入你自己的文件：设置 `baseURL`、`models[].id`、`contextWindow` 和 `input`，并导出 `apiKeyEnv` 指定的密钥（`BASALT_API_KEY` 默认为 `local`）。慢服务器请设置 `--timeout`，`--jobs` 设为服务器的并行槽位数。Claude Code 条件需设置 `CLAUDE_EXE` 和支持 Messages API 的 `ANTHROPIC_BASE_URL`；模型 id 固定写在 `run.mjs` 中。

### 与 Claude Code 的已知差距

- 没有自动预览验证：agent 必须自己调用 skill。
- 没有自动记忆目录；保存记忆仅提示。
- 没有 DeepSeek API 就没有网页搜索（[取证](../research/forensics/claude-vs-dsh.md)，F13）；网页工具包工作进行中。
- Headless 不加载 EvenDeeper persona、自动继续或 skill（[HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) 第 1 项差距）。
- 还没有项目级 `.claude/settings*.json` 或 `.mcp.json`（进行中）。
- 没有输出风格选择器、默认模型/effort 控件或自动归档（[设置对照](../research/SETTINGS-PARITY.md)）。
- 没有针对编辑的文件回退。
- 规划提示基于词法；以叙述方式提出多个交付物的请求，在第一次调用之前得不到提示。
- 在 Windows 上，Git Bash `bash` 工具只在 `danger-full-access` 下运行；在 `read-only` 与 `workspace-write` 下 agent 回退到 `pwsh`，PowerShell 5.1 的引号问题仍会导致失败。

<a id="security-notes"></a>
### 安全说明

- Hooks 以你的用户权限、在每次匹配的工具调用时运行 `settings.json` 中的任意命令。复制 settings 文件前请先审查。
- 权限规则是词法匹配。它们匹配命令文本而非效果：被允许的解释器或脚本仍可做任何事，别名和环境变量变化不会被解析，路径规则不跟随符号链接。请用沙箱来做隔离。
- Read-before-edit 只阻止文件工具的盲目或过期覆盖；shell 命令仍可写文件。
- 本地 `web_fetch` 还没有 SSRF 防护：它可以访问回环地址和私有网络地址。修复进行中。
- `preGrantedApps` 让 computer use 无需询问即可控制列出的应用；请保持列表简短。
- 指令文件和记忆会进入模型上下文，并可能发送给 provider；切勿在其中存放凭据。

<a id="model-dependence"></a>
### 模型依赖

所有测量都使用同一个本地模型。仅提示的改动（persona、提醒、工具说明）依赖模型是否遵循，更强或更弱的模型收益可能更少或更多。强制的改动在不同模型上行为一致，但模型反复触发拒绝时会多耗轮次。
