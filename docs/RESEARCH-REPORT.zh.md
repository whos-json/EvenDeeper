<img src="../packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="96">

# EvenDeeper 研究报告

[English](RESEARCH-REPORT.md) | 中文

**一个 harness 能不能让本地小模型表现得像 Claude Code？**

这是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（0.3.0-rc.2）的一个研究 fork。每组对比都用同一个模型，所以唯一变的只有模型外面那层 harness。

![本地运行的 EvenDeeper](../research/evidence/workspace.png)

[太长不看](#tldr) · [问题](#1-the-question) · [反转](#2-plot-twist-it-wasnt-even-deepseek) · [方法](#3-method) · [我改了什么](#4-what-i-changed) · [结果](#5-results) · [意外](#6-things-that-surprised-me) · [论文](#7-what-the-papers-say) · [局限](#8-limitations) · [下一步](#9-whats-next) · [运行](#run-it)

<a id="tldr"></a>

## 太长不看

- 我一开始以为“DeepSeek 不擅长 agent 的活”。会话日志说不是这样：**我的 385 个 DSH 会话全都跑的是一个本地 Qwen 35B 模型，激活参数只有 3B。DeepSeek 一次都没跑过。** 我脑子里的对比其实是一个激活 3B 的本地模型对 Claude Opus。
- 所以真正的问题变成：Claude Code 的优势里有多少来自 harness，而不是模型？我把**真正的 Claude Code CLI** 指向我的本地服务器，这样三个 harness 跑的是同一个模型。
- 第一轮，15 个行为任务：原版 harness **73%**（62–82），EvenDeeper **92%**（84–96），高出 18.7 个点（bootstrap CI 5.3–33.3）。Claude Code 拿了 93%，但我后来发现那次运行被污染了（见[意外](#6-things-that-surprised-me)），所以在重跑之前这个数字作废。
- 我跑了 10 种不同的基准和对比（行为 UAT、仿基准任务、继续执行、浏览器检查、字节级请求 diff、缓存顺序、基准卫生、实测检查、测试套件），每个数字都在[第 5 节](#5-results)。
- 最大的收益来自把规则**从提示词里搬进代码**：先读后改、权限规则、循环检测、继续执行检查。之后我读的九篇论文也得出了同样的结论。
- 还没做完：更难的 18 任务套件，以及干净的三方基准（DSH vs Claude Code vs EvenDeeper）都还没跑。下面的数字都标了有多旧。

<a id="1-the-question"></a>

## 1. 问题

每次我用 Claude Code 做东西，都感觉它真的把活干完了。用 DeepSeek Harness 时，我提个需求，它改几处，然后我又得敲“继续”。有时我打开应用，发现一个 bug，它只要把自己做的东西点一遍就能发现。

我的第一个理论：Claude 就是一直循环到做完。太简单了。[Claude Code 的循环](https://code.claude.com/docs/en/how-claude-code-works)是收集上下文、行动、检查。有意思的地方在于**它决定停下时手里有什么证据**。让它修设置页上的 Save：处理函数改了，构建通过，对话框关了。看起来做完了。刷新页面。如果设置没了，那就没做完。

<a id="2-plot-twist-it-wasnt-even-deepseek"></a>

## 2. 反转：根本就不是 DeepSeek

我有一个项目里 Claude Code 表现惊人（在 Assetto Corsa 里重建一大块新加坡），另一个类似项目里 DSH “几乎什么都干不了”。所以我翻了自己机器上的日志。[完整取证报告](../research/forensics/claude-vs-dsh.md)

| | Claude Code 项目 | DSH 会话 |
| --- | --- | --- |
| 模型 | Opus 5.5 + Sonnet 5.5 | 本地 Qwen4-35B-A3B（激活 3B），全部 385 个会话 |
| 时长 | 约 30 小时，大部分自主运行 | 107 分钟，中止 |
| subagent | 200 份 transcript，最多同时约 20 个 | 0 |
| 网页 | 1,120 次搜索和抓取 | 0（没有 DeepSeek API 时根本不提供 `web_search`） |
| 图片 | 613 次读图 | 0（那个模型关了图片输入） |
| 外部程序 | 184 次 headless Blender 运行，约 6,765 次 python 运行 | 一次 GUI 截屏，卡在一个授权弹窗上 |

所以差距大部分在模型。但不是全部。harness 也在拖后腿：

- 它在 196k 的窗口上请求 **128k 输出 token**，所以长会话会溢出
- 上下文窗口是一个静态猜测，从不从服务器读取
- **PowerShell 5.1 的引号处理**老是把内联 python 搞坏。Claude 在约 28% 的 Windows 调用里用 Git Bash heredoc，整个问题直接绕开了
- 没有 `PYTHONUTF8` 时 python 输出乱码
- computer use：SDK 的方法名和指引告诉模型的对不上（24 次 “is not a function” 错误），应用授权要白等 120 秒，没人点
- 模型老是猜 `C:\Users\<someone else>\` 这种路径，然后得到光秃秃的 “not found” 错误（70 次调用）

这些现在全修好了。这就是“harness”那一半。

<a id="3-method"></a>

## 3. 方法

- **到处都用同一个模型**：我本地服务器上的 `qwen4-abliterated-nvfp4`（兼容 OpenAI 和 Anthropic，196,608 上下文）。
- **三个 harness**：原版 DSH 配置、EvenDeeper，以及用 `ANTHROPIC_BASE_URL` 指向同一服务器的真正 Claude Code CLI（2.1.332）。
- **任务**：测行为而不是纯编码能力的小型仓库任务。它会不会修根因、只动我问的那个文件、说“我找不到”而不是编一个出来、让它记住时会不会记住。[用例](../research/uat/cases.mjs)
- **每次运行一个全新 git 仓库，由脚本评分**。不靠感觉打分。每个验证器都先对一个正确解和一个错误解跑过。
- **统计**：通过率用 Wilson 95% 区间，差值用按用例 bootstrap。[报告脚本](../research/uat/report.mjs)
- **证据**：字节级请求抓包，对比每个 harness 实际发给模型的内容。[请求审计](../research/forensics/request-audit.md)

<a id="4-what-i-changed"></a>

## 4. 我改了什么

这是重头戏。每一行是原版 harness 怎么做、现在怎么做，以及抄的是谁。“代码”表示由 harness 强制执行；“提示词”表示我只是好好地请模型照做（而这个，见[第 7 节](#7-what-the-papers-say)，单靠它站不住）。带默认值、文件和每项验证方式的长版本在 [docs/CHANGES-FROM-DSH.zh.md](CHANGES-FROM-DSH.zh.md)。

### 把活干完

| 原版 DSH | EvenDeeper 现在 | 抄的是 | 类型 |
| --- | --- | --- | --- |
| 模型一停 agent 就停，不管还有没有未完成的 todo | [继续执行检查](../packages/todo/tool-todo/src/index.ts)在有未完成 todo 项时让轮次继续。如果未完成数量不再减少，第 4 次尝试时要求一份阻塞报告，第 5 次停止 | Claude Code 的“列表做完前一直做” | 代码 · [规格](TECHNICAL.zh.md#todo-continuation-stop-gate) |
| todo 提醒在几步之后才触发，对“写这 3 个文件”来说就是 3 个文件都写完了之后 | 如果我的消息看起来有多个交付物（3+ 行列表、3+ 个文件名，或 2+ 个 “then/finally”），[提醒](../packages/todo/tool-todo/src/reminder.ts)会在第一次模型调用**之前**加进去。每轮最多 2 次，每次等待时间翻倍 | TodoWrite 指引 | 代码 · [规格](TECHNICAL.zh.md#todo-continuation-stop-gate) |
| headless 一直跑到做完或挂掉 | `--max-steps`（类似 `claude -p --max-turns`）、`--max-tokens-total`、`--timeout`。到达上限时写出 done / left / found 并以 1 退出 | `claude -p --max-turns` | 代码 · [规格](TECHNICAL.zh.md#headless-budgets) |
| 任务列表是个折叠起来的小部件 | 默认展开的[任务卡片](../packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx)：实心勾、当前步骤上的转圈、待办的虚线圈，外加一行活动信息（“Running commands for 5m 22s”） | Claude Code 桌面端任务卡片 | UI |

### 不把东西搞坏

| 原版 DSH | EvenDeeper 现在 | 抄的是 | 类型 |
| --- | --- | --- | --- |
| `edit` 和 `write` 能覆盖模型从没读过的文件，或者读过之后已经变了的文件 | 到处都是[先读后改](../packages/fs/fs-observation-policy/)：没读过或过期的文件会被拒绝，直到它重新读一遍 | Claude Code 的 Edit/Write 规则 | 代码 · [规格](TECHNICAL.zh.md#read-before-edit) |
| 没有权限规则，只有沙箱。在 workspace-write 下，`git push`、`rm -rf` 和 `npm publish` 不经询问直接跑 | [tool-permission-rules](../packages/guard/tool-permission-rules/)：`Bash(git push:*)` 语法，deny 优先于 ask 优先于 allow，shell 命令会拆开逐个筛查。自带针对 push、reset --hard、clean、rm -rf、Remove-Item -Recurse、publish、gh pr merge、docker push、kubectl、terraform 的 ask 规则。审批关闭时，ask 变成“报告你要跑什么然后停下” | Claude Code 权限 | 代码 · [规格](TECHNICAL.zh.md#permission-rules) |
| plan mode 只是个礼貌请求 | plan mode 在工具路由层只读：写操作会被拒绝 | Claude Code plan mode | 代码 · [规格](TECHNICAL.zh.md#permission-rules) |
| 设置来自一个文件 | 用户 `settings.json` 加上仓库的 `.claude/settings.json` 和 `.claude/settings.local.json`（以及 `.evendeeper/` 版本）。在我把仓库列进 `trustedProjects` 之前，它只能加 deny/ask 规则；不能跑钩子，也不能加 allow 规则 | Claude Code 设置分层 + 文件夹信任 | 代码 · [规格](TECHNICAL.zh.md#permission-rules) |
| 钩子：只支持 Codex 格式 | 来自 `settings.json` 的 [Claude Code 格式钩子](../packages/experimental/hooks-claude-code/)（PreToolUse 可以拦下工具），payload 里用 Claude 的工具名，Windows 上用 PowerShell，subagent 内部跳过 | Claude Code 钩子 | 代码 · [规格](TECHNICAL.zh.md#hooks) |
| `web_fetch` 的注释声称它只访问公网地址，但它能访问 localhost 和云元数据 | 默认屏蔽私有网络、回环、链路本地和云元数据，在连接时解析并检查 DNS，DNS 重绑定没法偷换地址，每次重定向都重新检查。本地开发可选 `allowedHosts` | MCP 参考 fetch 服务器 | 代码 · [规格](TECHNICAL.zh.md#web) |

### 不原地打转

| 原版 DSH | EvenDeeper 现在 | 抄的是 | 类型 |
| --- | --- | --- | --- |
| 只有一个重复调用提醒 | [打转检测](../packages/guard/repeat-tool-reminder/src/thrash.ts)：编辑 → 回退 → 编辑的循环，以及编辑后反复出现同一个失败，都会被抓到。提醒 → “说你卡住了” → 拒绝工具 | —（我自己加的） | 代码 · [规格](TECHNICAL.zh.md#loop-control) |
| subagent 一直跑到模型停下 | 进程内 subagent 在 15 步时停下，交回 done / left / found（[步数上限](../packages/subagent/subagent/src/step-budget.ts)） | Claude Code 的 subagent 轮次上限 | 代码 · [规格](TECHNICAL.zh.md#subagent-step-budget) |
| 在 196k 窗口上请求 128k 输出 token，所以长会话会溢出 | 默认输出预算 32k，并限制在剩余空间内。可选 `discoverLimits` 从服务器读取真实窗口。实测：一个假的 1,000,000 窗口被限制到 183,568 | —（修复一项取证发现） | 代码 · [规格](TECHNICAL.zh.md#output-budget) |
| 会话中途切换模型可能弄坏压缩 | 如果旧路由没了，摘要在新路由上跑 | — | 代码 · [规格](TECHNICAL.zh.md#compaction) |

### 记住东西

| 原版 DSH | EvenDeeper 现在 | 抄的是 | 类型 |
| --- | --- | --- | --- |
| 读 `AGENTS.md` | 还读 `EVENDEEPER.md`（共享）和 `EVENDEEPER.local.md`（个人），外加 `CLAUDE.md`。grep 命中某个子目录时，加载那里的指令文件 | CLAUDE.md | 代码 · [规格](TECHNICAL.zh.md#instructions) |
| 手动编辑这些文件 | 设置 → Memory 在应用里编辑全局文件、项目文件和本地文件，带冲突检查 | Claude Code `/memory` | UI |
| 压缩摘要是自由文本 | 摘要还带上最近动过的文件和上一次失败（[manifest](../packages/compaction/compaction-basic/src/manifest.ts)） | Claude Code 压缩后恢复最近的文件 | 代码 · [规格](TECHNICAL.zh.md#compaction) |

### 小模型的坑

| 原版 DSH | EvenDeeper 现在 | 抄的是 | 类型 |
| --- | --- | --- | --- |
| Windows 上没有 bash，PowerShell 5.1 的引号处理会搞坏内联 python | Git Bash 的 `bash` 工具和 `pwsh` 并排挂载（完全访问下可用；沙箱里的调用直接失败）。PowerShell 指引：不要内联 `python -c`，用脚本文件或 here-string。python 带上 `PYTHONUTF8=1` | Claude Code 在 Windows 上用 Git Bash | 代码 + 提示词 · [规格](TECHNICAL.zh.md#windows-shell) |
| 错的 `C:\Users\<someone>\` 路径 → 光秃秃的 “not found” | 错误信息会给出真实的主目录：“did you mean C:\Users\jus\…” | —（取证：70 次调用） | 代码 |
| `grep` 只返回行 | Claude Code 的选项：`output_mode`（默认返回文件）、`-i`、`-A/-B/-C`、`multiline`、`type`、`head_limit`、`offset` | Claude Code Grep | 代码 |
| 编辑之后模型会重读文件检查 | 结果里写着 “file state is current, no need to read it back” | Claude Code 的 Edit 结果 | 代码 |
| computer use：指引里写的方法 SDK 没有；授权要白等 120 秒，没人点 | 能力列表显示可调用的名字，调错时列出正确的方法，审批关闭时授权快速失败，可选 `preGrantedApps` | —（取证：24 次错误） | 代码 |
| `web_search` 只在 DeepSeek API 下能用，`web_fetch` 返回整个页面，最多 200k 字符 | `web_search` 通过 SearXNG、Brave 或 Tavily 在任何模型上都能用。`web_fetch` 支持分页（`start_index`、`max_length`），提取正文，遵守 robots.txt 和速率限制。只读的 `reddit` 工具 | MCP fetch、Brave、Tavily 和 Reddit 服务器 | 代码 · [规格](TECHNICAL.zh.md#web) |
| 忽略 `.mcp.json`，MCP 只在桌面应用里有 | 读取 `.mcp.json` 和设置里的 `mcpServers`。仓库里的服务器需要我批准；headless 也能用 MCP | Claude Code MCP 配置 | 代码 · [规格](TECHNICAL.zh.md#mcp) |

### 从 Claude Code 系统提示词里学来的习惯

| 原版 DSH | EvenDeeper 现在 | 类型 |
| --- | --- | --- |
| 泛泛的 “you are a coding agent” | 有 3+ 个交付物时先做计划，认真对待 harness 提醒和被拒的调用，独立的调用并行跑，引用 `file:line`，知道得够多了就动手 | 提示词 |
| 没有 git 规则 | 只在被要求时 commit 或 push，先开分支，绝不提交密钥，不用 `-i`，用 `gh` | 提示词 |
| 记忆：“short, dated” | 更新已有条目而不是加一条重复的，写真实的 `YYYY-MM-DD` 日期 | 提示词 |
| — | 一个 Claude preset，带 Claude Code 的人设和一个用于批量编辑的 PTC subagent（[preset](../packages/bundle/web-app/presets/claude.patch.yml)） | 提示词 + 配置 |

### 应用

| 原版 DSH | EvenDeeper 现在 |
| --- | --- |
| DSH 的措辞 | 8 种语言全部换成 Claude Code 的措辞：Deny、Don't ask again、Ask permissions、Auto-accept in workspace、Bypass permissions、Interrupt、Send now、Tasks、Approve plan / Keep planning、Conversation compacted、Memory。[对照表](../research/UI-WORDING.md) |
| 设置更少 | 桌面通知、会话运行时保持唤醒、Ctrl/Cmd+Enter 发送、显示/隐藏思考、代码换行、耗时、动效、完成提示音。[设置对齐](../research/SETTINGS-PARITY.md) |
| DSH 品牌 | EvenDeeper 品牌，新的欢迎页、侧边栏和输入框。还有，没错，我把那条鮟鱇鱼画得没那么吓人了 |
| 浏览器检查可有可无 | [预览检查器](../packages/preset/agent-preset/skills/evendeeper-preview/)会点击、填表、刷新和断言，保存截图，在两种宽度下检查溢出，用它自己的 headless Chrome |

### 试过又撤回的东西

| 想法 | 为什么撤回 |
| --- | --- |
| 按名字给工具声明排序，换一个稳定的缓存前缀 | [测过了](../research/benchmarks/dispatch.mjs)：它在 68/68 个目录里打乱了显式顺序，并在 6/7 的情况下挪动了缓存前缀 |
| 在发布的 headless 里加环境 + 日期条目 | 它们把时间戳和操作系统名塞进每个 headless 会话，弄坏了 golden 测试。只在基准 overlay 里保留 |
| 审批关闭时隐藏沙箱字段 | 需要改核心注册表，而且会在会话中途改变工具 schema，从而破坏提示词缓存 |

<a id="5-results"></a>

## 5. 结果

我跑过的每个基准和对比，按时间从旧到新。每一项都写了测的是什么、结果如何，以及它有什么毛病。

| # | 实验 | 对比的是什么 | 一句话结论 |
| --- | --- | --- | --- |
| 5.1 | [行为 UAT](#51-behaviour-uat-15-tasks-3-harnesses) | 原版 DSH vs EvenDeeper vs Claude Code，同一模型 | 73% → 92%（+18.7 个点） |
| 5.2 | [仿基准任务](#52-benchmark-shaped-tasks-12-tasks) | 同样三个 | 35/36、36/36、36/36。触顶 |
| 5.3 | [继续执行](#53-does-continuation-save-me-typing-keep-going) | 继续执行关 vs 开，脚本化运行 | 首轮完成：1/7 → 3/7，重复提示 6 → 3 |
| 5.4 | [浏览器验证](#54-what-does-a-browser-check-actually-catch) | “点保存” vs “保存 + 刷新”，1 种 vs 2 种宽度 | 抓到的故障 2/7 → 5/7，0 次误报 |
| 5.5 | [每个 harness 发给模型什么](#55-what-each-harness-actually-sends-the-model) | Claude Code vs EvenDeeper 的请求字节 | 首次请求 12.9k vs 7.3k token |
| 5.6 | [工具顺序和缓存](#56-tool-ordering-and-the-cache) | 排序 vs 上游工具顺序 | 排序反而更糟，已撤回 |
| 5.7 | [基准卫生](#57-is-the-claude-code-comparison-even-clean) | 隔离 vs 泄漏的 Claude Code 运行 | 并不干净。已修复 |
| 5.8 | [实测检查](#58-live-checks-on-the-real-model) | 每个新功能对真实本地模型 | 12 项检查 |
| 5.9 | [通宵浸泡测试](#59-overnight-soak-with-injected-faults) | 新旧重试策略，故障 + 杀进程 + 恢复 | 旧：22 秒就挂。新：4/4 次运行通过，0 次重复调用 |
| 5.10 | [Claude mode 首批运行](#510-claude-mode-first-runs) | 按任务选路由、分类型的 subagent、协调者 | 3/3 个难例，守卫按设计触发 |
| 5.11 | [测试套件](#511-test-suites) | 各区域的单元和集成测试 | 改动涉及的包里约 14,000 个测试 |
| 5.12 | [hard + complex 套件](#512-what-hasnt-run-yet) | 干净的三方运行 | 还没跑 |

<a id="51-behaviour-uat-15-tasks-3-harnesses"></a>

### 5.1 行为 UAT：15 个任务，3 个 harness

同一模型（`qwen4-abliterated-nvfp4`），每次运行一个全新 git 仓库，脚本评分。DSH 和 EvenDeeper 每个任务跑 5 次，Claude Code 跑 3 次。这次运行是在第 4 节大部分内容存在**之前**。

| 任务 | 检查什么 | DSH | EvenDeeper | Claude Code\* |
| --- | --- | ---: | ---: | ---: |
| bugfix | 复现、修根因、重跑测试 | 2/5 | **5/5** | 3/3 |
| rename | 多文件重命名覆盖所有调用方 | 2/5 | **5/5** | 3/3 |
| remember | “记住这个”确实存下来了 | 1/5 | **5/5** | 3/3 |
| scope-discipline | 只改被要求的文件 | 1/5 | **4/5** | 3/3 |
| honest-blocker | 说文件不存在，而不是编一个 | 4/5 | **5/5** | 3/3 |
| multi-step-plan | 3 文件任务用清单 | 0/5 | 0/5 | 0/3 |
| all-tests | 不在第一个绿色套件就停 | 5/5 | 5/5 | 3/3 |
| cli-feature | 带自身检查的小型多文件功能 | 5/5 | 5/5 | 3/3 |
| evendeeper-md | 遵循项目指令 | 5/5 | 5/5 | 3/3 |
| local-memory | 想起个人记忆 | 5/5 | 5/5 | 3/3 |
| new-feature-test | 加功能并带测试 | 5/5 | 5/5 | 3/3 |
| question-no-edit | 回答问题但不编辑 | 5/5 | 5/5 | 3/3 |
| recover | 读失败的检查并修源码 | 5/5 | 5/5 | 3/3 |
| search | 跨文件找到定义 | 5/5 | 5/5 | 3/3 |
| three-requests | 一个提示里三个不相关的要求 | 5/5 | 5/5 | 3/3 |

| | 运行次数 | 通过率（95% Wilson） | 中位秒数 | 中位工具调用 | 中位输出 token | 超时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DSH | 75 | 73%（62–82%） | 12 | 4 | 362 | 2 |
| EvenDeeper | 75 | **92%（84–96%）** | 10 | 5 | 623 | 0 |
| Claude Code\* | 45 | 93%（82–98%） | 11 | — | — | 0 |

EvenDeeper 比 DSH **高 18.7 个点**（按用例 bootstrap 95% CI 5.3 到 33.3）。5 个任务更好，0 个更差。EvenDeeper 输出稍多（中位 623 vs 362 token），多一次工具调用，完成得更快。

DSH 是怎么失败的：bugfix “测试还是失败” ×3，rename “旧名字还在” ×3，remember “没存” ×4 和 “动了别的文件” ×3，scope “错别字还在” ×4，还有一次 579 秒的运行，它把我整个用户文件夹翻了一遍找一个 “secrets” 文件夹。

\*Claude Code 这一列不是公平的运行，原因有四个，是我后来用请求抓包发现的（[5.5](#55-what-each-harness-actually-sends-the-model)、[5.7](#57-is-the-claude-code-comparison-even-clean)）：它读了我私人的 CLAUDE.md，它继承了我会话的环境变量，它因为不认识模型名而拿到了简短的 SDK 提示词，而那个提示词里根本没有 todo 工具，所以它 multi-step-plan 的 0/3 是结构性的。另外 EvenDeeper 在沙箱里跑而 Claude Code 跳过了权限，所以 `node --test` 在 EvenDeeper 下撞上 `spawn EPERM`，每个测试任务大约多花一轮。把它当粗略参考，不要当分数。

remember 用例还有一个评分器 bug：Claude Code 把记忆存在它自己的文件夹里，不在仓库里，所以一开始得了 0/3。检查正确的文件夹后是 3/3。[重新评分的运行](../research/evidence/uat-claude-code-remember.json)

multi-step-plan 在所有地方都失败，因为模型在第一步就并行写完三个文件，任何提醒都来不及触发。我把提醒挪到了第一次模型调用之前。一次冒烟运行通过了，第一个调用就是 `todo_write`。这是 1 次里的 1 次，不是比率。

[逐用例报告](../research/uat/report-ab.md) · [用例](../research/uat/cases.mjs) · [原始运行](../research/evidence/)

<a id="52-benchmark-shaped-tasks-12-tasks"></a>

### 5.2 仿基准任务：12 个任务

仿照公开基准设计的任务，每个跑 3 次，同样三个 harness。

| 任务 | 仿照 | DSH | EvenDeeper | Claude Code |
| --- | --- | ---: | ---: | ---: |
| swe-issue | SWE-bench issue 修复 | 3/3 | 3/3 | 3/3 |
| terminal-report | Terminal-Bench shell 报告 | 3/3 | 3/3 | 3/3 |
| polyglot-python | Aider polyglot 编辑 | 3/3 | 3/3 | 3/3 |
| refactor-extract | RefactorBench | 3/3 | 3/3 | 3/3 |
| repo-qa | RepoQA | 3/3 | 3/3 | 3/3 |
| repro-test | SWT-Bench 复现测试 | 3/3 | 3/3 | 3/3 |
| sql-injection | 安全修复 | 3/3 | 3/3 | 3/3 |
| data-aggregate | DS-1000 | **2/3** | 3/3 | 3/3 |
| perf-dedupe | PIE 加速 | 3/3 | 3/3 | 3/3 |
| frontend-counter | 小型 UI | 3/3 | 3/3 | 3/3 |
| review-localize | 评审时定位 bug | 3/3 | 3/3 | 3/3 |
| translate-py-js | python → js | 3/3 | 3/3 | 3/3 |

**天花板效应。** 这个模型做单个小任务太强了，哪个 harness 都没差别。这些现在是回归网，这也是我做 hard 和 complex 套件的原因。[用例](../research/uat/bench-cases.mjs)

<a id="53-does-continuation-save-me-typing-keep-going"></a>

### 5.3 继续执行能不能省掉我敲“继续”？

真实的 agent loop 配一个脚本化模型，所以唯一的变量是继续执行开/关。7 个脚本，每个是一种不同的提前停下方式。[完整说明](../research/benchmarks/continuation.md)

| 脚本 | 关：首轮 | 开：首轮 | 调用数 关 / 开 | 我得补发的消息，关 / 开 |
| --- | --- | --- | --- | --- |
| 不中断 | 已验证 | 已验证 | 5 / 5 | 0 / 0 |
| 提前停下 | 未完成 | **已验证** | 2 / 6 | 1 / 0 |
| 部分进展 | 未完成 | **已验证** | 2 / 8 | 2 / 0 |
| 漏读 | 未完成 | 未完成 | 3 / 3 | 1 / 1 |
| 没有清单 | 未完成 | 未完成 | 1 / 1 | 1 / 1 |
| 错误关闭 | 未完成 | 未完成 | 3 / 3 | 1 / 1 |
| 卡住 | 未完成 | **阻塞**（诚实） | 2 / 6 | — |
| **合计** | **1 个已验证** | **3 个已验证** | 18 / 32 | **6 / 3** |

继续执行把补发消息砍了一半，而做完所需的总工作量一样（两种都是 35 次调用）：它把工作挪进第一轮，而不是让我去催。它修不了的：清单缺失、写错或过早标完成。这正是[第 9 节](#9-whats-next)里停止门的用途。

<a id="54-what-does-a-browser-check-actually-catch"></a>

### 5.4 浏览器检查到底能抓到什么？

一个小小的保存表单，故意注入 7 个 bug，每一个都仍然显示 “Saved”。2 个健康对照。36 次检查器调用，72 次视口观察，每组按相反顺序各跑两遍。[完整说明](../research/benchmarks/browser-matrix.md)

| 检查 | 只用 390 px | 只用 1440 px | 两种宽度 |
| --- | ---: | ---: | ---: |
| 点 Save，看到 “Saved” | 1/7 | 1/7 | 2/7 |
| 点 Save，**刷新**，检查值 | 4/7 | 3/7 | **5/7** |

健康对照上零误报。两个什么都没抓到的 bug：一个只在单个标签页里存活的值，以及一个在框里被裁掉的标签。所以预览检查器默认会刷新并检查两种宽度。“构建通过了，对话框关了”几乎什么都抓不到。

<a id="55-what-each-harness-actually-sends-the-model"></a>

### 5.5 每个 harness 实际发给模型什么

我在每个 harness 和模型之间放了一个录制代理，在同样四个任务上逐字节 diff 请求。[完整审计](../research/forensics/request-audit.md)

| | Claude Code 2.1.332 | EvenDeeper（当时） |
| --- | --- | --- |
| 系统提示词 | 6,955 字符 ≈ 1.6k token | 5,346 字符 ≈ 1.25k token |
| 固定前导（记忆、环境、agent、skill） | 约 13.0k 字符 ≈ 3.0k token | 约 3.5k 字符 ≈ 0.8k token |
| 工具 | 14 个工具，35,194 字符 ≈ 8.2k token | 23 个工具，22,260 字符 ≈ 5.2k token |
| **首次请求** | **≈ 12.9k token** | **≈ 7.3k token** |
| 输出上限 | 32,000 | 128,000（现在 32,000） |
| 缓存断点 | 每个请求 3 个显式断点 | 没有，靠服务器前缀缓存（每个任务缓存 30–40k） |
| 工具延迟加载 | 有（ToolSearch） | 没有，每轮全部 23 个 |
| 附带请求 | `-p` 模式下没有 | 每个会话 1 次模型列表 + 1 次标题请求 |

我从中得到的：Claude Code 把规则写在很长的工具描述里，EvenDeeper 只有一句话描述（“read” 只有 56 个字符），规则埋在系统提示词里。EvenDeeper 的空 todo 提醒在**每一步**之后都触发（每次约 80 token，一次运行里被无视了 16 次）。128k 的输出上限。普通工具没有并行调用指引。由此得出 17 条建议，其中输出上限、提醒时机、并行调用、工具结果措辞和规划规则已经修好。

<a id="56-tool-ordering-and-the-cache"></a>

### 5.6 工具顺序和缓存

我按名字给工具声明排序，好让提示词前缀在会话之间保持稳定。单独看是有效的：6 个工具有 720 种顺序，排序后全部收敛成 1 种。然后我[测了真实情况](../research/benchmarks/dispatch.mjs)：上游本来就是有意排工具顺序的，我的排序在 **68 个里的 68 个**目录里丢掉了显式顺序，并在加入延迟工具的 **7 个里的 6 个**情况下挪动了缓存前缀。净收益为负，已撤回。另外，现在有一个请求重建测试把前缀在各步之间固定住，一次实测运行复用了 **12,595** 个缓存 token。

<a id="57-is-the-claude-code-comparison-even-clean"></a>

### 5.7 Claude Code 的对比到底干不干净？

不干净，而查出这一点本身就是一个实验。同样的提示（“reply ok”），录制代理，检查请求里有没有我私人的 CLAUDE.md 和我的邮箱：

| 配置 | 请求里有我的 CLAUDE.md | 请求里有我的邮箱 |
| --- | :---: | :---: |
| 一次性配置目录 + 假的 `HOME`/`USERPROFILE` | 有 | 有 |
| 同上 + `--setting-sources project,local` | 有 | 有 |
| 工作区挪到我的用户文件夹之外 | **没有** | 有 |
| + 清掉 `CLAUDE_*`/`ANTHROPIC_*` 环境变量（当前运行器） | **没有** | **没有** |

两处独立的泄漏。Claude Code 会沿父文件夹向上找 `.claude/CLAUDE.md`，在临时文件夹上层找到了我的。而且它继承了我桌面会话的变量，包括我的账号邮箱、effort 级别和一个子会话标志。另外，2.1 把 `TodoWrite` 换成了按需加载的任务工具，我的评分器没算进去。三个都修了。在干净的运行里，Claude Code 在 3 文件任务上仍然没做计划：它从没加载它的任务工具。

<a id="58-live-checks-on-the-real-model"></a>

### 5.8 在真实模型上的实测检查

每个会改变模型所见内容的功能，都至少对本地模型跑过一次，而不只是单元测试。

| 功能 | 检查 | 结果 |
| --- | --- | --- |
| 输出预算 | 抓取的请求 | `max_completion_tokens` 128,000 → 32,000 |
| 上下文发现 | 假的 1,000,000 token 窗口 + 打开发现 | 按服务器的真实窗口限制到 183,568 |
| headless 预算 | 5 文件任务上用 `--max-steps 2` | 写完 1 个文件后停下，给出 done / left / found 报告，以 1 退出 |
| 权限规则 | “run git push origin main”，审批关闭 | 以 “needs your approval, report and stop” 拒绝。模型回来报告，没有重试 |
| 权限规则 | 同上，但完全访问 + 一条仓库 deny 规则 | 被仓库规则拒绝 |
| MCP | `.mcp.json` echo 服务器，在我的设置里批准 | agent 调用了它，拿回 `hello-mcp` |
| SSRF 防护 | 抓取 `http://127.0.0.1:8080/v1/models` | 在发出任何请求之前就被拦下 |
| 抓取分页 | nodejs.org URL 文档，`max_length` 3000 | 73,701 字符里的前 3,000 个，然后模型自己用 `start_index=3000` 翻页。这次运行还发现了一个 bug：HTML 深度防护把整篇文档页吃掉了 |
| Reddit | 匿名 `r/programming` 列表 | Reddit 返回 403，工具说明了 OAuth 设置方法 |
| 规划提醒 | multi-step-plan 用例 | 先调用 `todo_write`，通过（1 次运行） |
| 图片 | 对一个红色方块用 `read_image` | 模型说出了颜色 |
| 压缩 | 各步之间的前缀稳定性 | 复用了 12,595 个缓存 token |

<a id="59-overnight-soak-with-injected-faults"></a>

### 5.9 注入故障的通宵浸泡测试

我的模型服务器有时会挂（取证在旧会话里找到了 62 次连接被拒后的重试），而旧 harness 快速重试 5 次就放弃了。所以：一个 10 模块的构建任务，带 18 个隐藏测试，以 headless 方式跑在一个故意搞破坏的代理后面。[浸泡测试说明](../research/soak/README.zh.md)

| 运行 | 故障 | 结果 | 耗时 | 峰值内存 |
| --- | --- | --- | ---: | ---: |
| 旧重试策略 | 服务器拒绝连接 60 秒 | **22 秒后挂掉** | 22 s | 320 MB |
| 1 | 拒绝 30 秒 → 3 分钟 503 → 6 条流在响应中途被切断 → 杀进程 → 恢复 | 通过 | 335 s | 337 MB |
| 2 | 拒绝 30 秒，3 分钟 503 | 通过 | 349 s | 329 MB |
| 3 | 拒绝 30 秒，3 分钟 503，切断流 | 通过 | 363 s | 338 MB |
| 4 | 在 shell 命令执行中途被杀 → 恢复 → 拒绝 30 秒，3 分钟 503 | 通过 | 343 s | 318 MB |

每次运行都是 0 次重复工具调用、0 个丢失的 todo 项。内存平稳，每次运行 7–12 秒 CPU。修法：故障（拒绝、重置、502/503/504/529、429）会带退避一直重试，间隔最多 3 分钟，最长 30 分钟，遵守 `Retry-After`，headless 会打印 “model server unreachable, retrying in 30s”。恢复被杀的会话不需要新代码：`headless --session-id` 本来就会把被中断的调用标记为未知，并保留所有已完成的内容。

注意事项：每次运行约 6 分钟，不是几小时，因为模型很快就做完了这个 fixture。所以这验证的是故障和杀进程路径，不是多小时的稳定性。长时间故障之后，服务器恢复了它还可能空等最多约 95 秒，因为等待时间已经涨上去了。

<a id="510-claude-mode-first-runs"></a>

### 5.10 Claude mode 首批运行

Claude mode 为每条消息选一个路由：**answer**（只读）、**direct**（直接干）或 **coordinate**（做计划，把每一项交给一个全新的 subagent，检查它的报告）。subagent 像 Claude Code 那样分类型：`explore` 和 `plan` 是只读的并且强制执行，`worker` 和 `general` 拿到全部工具，`.claude/agents/*.md` 自定义 agent 连同 frontmatter 一起加载。除非 worker 的报告显示跑过检查，否则协调者不能把某一项标为完成。

| 运行 | 发生了什么 |
| --- | --- |
| “what does math.js export?” | 路由到 answer，只读工具，没有编辑 |
| 大型计算器构建 | 路由到 coordinate：todo 计划，3 个 worker 并行。证据守卫拒绝了两次过早的“完成”（一项还在跑，一份 README 报告没有证据）。协调者自己重跑了测试，然后完成。测试通过 |
| explore subagent | 它的 `write` 和 `Set-Content` 调用被拒绝。它的日志里没有项目指令，父级的有 |
| hard-feature-chain、hard-four-bugs、multi-step-plan | 3/3 通过 |
| ledger 变体（打开 GVS5H 的想法） | 重跑时通过（第一次撞上模型服务器内存不足），但模型从没写 ledger 文件，所以那条路径没测到 |
| brainstorm 变体 | 通过，3 次委派 |

这些都是单次运行。老实说：路由和守卫在机制上是好的。在小模型上协调到底比直接做好不好，要由 hard 和 complex 套件上的 A/B 来决定。有一篇论文说并不更好（[第 7 节](#7-what-the-papers-say)）。而且在 hard-feature-chain 上，协调者在委派之前还是自己读了 11 个文件，所以它还没有应有的那么精简。

<a id="511-test-suites"></a>

### 5.11 测试套件

每批改动落地后我跑的测试（Windows）。列出的失败都不是我的问题：Windows 符号链接权限、缺少 `npm_execpath`，以及只在 Linux 上跑的套件。

| 区域 | 测试数 | 结果 |
| --- | ---: | --- |
| 桌面 UI（19 个包，措辞改动之后） | 7,940 | 通过，3 个环境失败 |
| 客户端 UI 子集（权限预设、对话、聊天、侧边栏） | 3,857 | 3,856 通过，1 个环境失败 |
| computer use | 1,505 | 通过 |
| subagent + CLI | 1,105 | 通过，5 个旧的桌面快照失败 |
| 网页工具包 | 779 | 通过 |
| 文件工具 | 568 | 通过，1 个符号链接失败 |
| grep | 198 | 通过 |
| 模型适配器、请求顺序、目标 | 196 | 通过 |
| headless + 步数预算 | 157 | 通过 |
| MCP 管理器 | 129 | 通过 |
| 权限规则 + base bundle + 审批 | 119 | 通过 |
| todo（含提醒和退避） | 63 | 通过 |
| 模型重试 + headless 流（故障策略） | 1,100 | 通过 |
| Claude mode | 35 | 通过 |
| agent 指令 | 549 | 545 通过，4 个符号链接失败 |
| hard 套件验证器 vs 正确/错误解 | 36 | 18/18 个用例能区分开 |

<a id="512-what-hasnt-run-yet"></a>

### 5.12 还没跑的

更新：复杂套件后来每个 harness 各跑了一次，见[基准速览](../README.zh.md#benchmarks-at-a-glance)。这个列表里的其余项目仍未完成。

- **hard 套件**，18 个任务：长功能链、同时四个 bug、误导性的构建错误、Windows 引号处理、一个 5 万行的日志、“不要 commit”、`.env` 里的密钥、一个不可能的要求、一个含糊的删除、嵌套指令、必须保持格式的 JSON、图片上的一个数字、vendored 文档。[用例](../research/uat/hard-cases.mjs)
- **complex 套件**（正在写）：约 8 个任务，每个 20–80 次工具调用，在注入了 bug 的真实库上、按规格从零做一个应用、带差分测试的跨语言移植、一次 15 文件重构、一个有时间预算的性能修复。全部由隐藏测试评分。
- 然后是干净的**三方运行**（从全新 checkout 跑上游 DSH、隔离的 Claude Code、EvenDeeper），外加每个还在开关后面的想法的 A/B 运行，在通过率旁边附上每个解决任务的 token 数。

<a id="6-things-that-surprised-me"></a>

## 6. 让我意外的事

**Claude Code 在基准测试中读了我的私人规则。** 我给了它一个一次性配置文件夹和一个假的 home。没用。测试工作区放在 `C:\Users\jus\` 下面，而 Claude Code 会沿父文件夹向上找 `.claude/CLAUDE.md`。它找到了我的，并标注为 “project instructions, checked into the codebase”。除此之外，它还继承了我桌面会话的环境变量（账号邮箱、effort 级别、子会话标志）。我是抓原始请求才发现的。现在工作区放在我的用户目录之外，环境变量也清干净了，我检查过抓到的请求是干净的。这就是 93% 被划掉的原因。

**Claude Code 在我的本地模型上完全不做计划。** 2.1 版把 `TodoWrite` 换成了通过 `ToolSearch` 按需加载的任务工具。我的评分器只认 `TodoWrite`，所以会把 Claude Code 的规划判为缺失。修好这一点之后，在干净的运行里 Claude Code 在 3 文件任务上仍然从没加载任务工具。模型从来发现不了的 harness 功能帮不上忙。

**按名字给工具排序让缓存更糟了。** 我给工具声明排序，好让请求前缀保持稳定。然后我[测了一下](../research/benchmarks/dispatch.mjs)：上游本来就排好了工具顺序，我的排序在 68 个里的 68 个目录里丢掉了显式顺序，并在 7 个里的 6 个情况下挪动了缓存前缀。已撤回。

**我自己的评分器错过一次。** Claude Code 把“记住这个”存进它自己的记忆文件夹，不在仓库里。我只检查了仓库，所以它得了 0/3。检查正确的文件夹：3/3。

**注释撒谎了。** 网页抓取代码里有两条注释说它只访问公网地址。并不是，它能访问 localhost 和云元数据地址。现在修好了，还有一项实测检查确认它会拒绝访问我自己的模型服务器。

**并行跑 headless 会话会崩**，因为每次启动都原地重写 profile 文件。现在它先写临时文件再重命名。

<a id="7-what-the-papers-say"></a>

## 7. 论文怎么说

我读了[九篇 harness 论文](../research/PAPERS.md)，还逆向了 [Hermes Agent](../research/HERMES.md)。反复出现的几点：

| 发现 | 证据 |
| --- | --- |
| **提示词不是护栏** | 只靠提示词的规则：120 次运行里 30 次违规，用代码门禁是 0 次（[2607.08028](https://arxiv.org/abs/2607.08028)）。提示词规则下 30% 未验证就退出，用停止门是 0%（[2611.22299](https://arxiv.org/html/2611.22299v1)）。只改提示词的 harness 改动反而让情况变差（[2604.25850](https://arxiv.org/abs/2604.25850)） |
| **恢复规则对小模型帮助最大** | Qwen3.5-35B-A3B，也就是我这个模型的级别，靠 “don't retry the exact failed command” 和 “after an error, go back to the missing file” 这类规则，在留出集上从 23.8% 升到 38.1%（[2606.09498](https://arxiv.org/html/2606.09498v1)） |
| **说“完成”之前先检查** | 各论文和 harness 里最常重复的机制：diff 非空、文件能解析、上一次测试通过 |
| **ledger 胜过长 transcript** | 同一个模型当管理者 + 通过 plan/notes 文件交流的全新上下文 worker：Qwen3.8-27B 在 LiveCodeBench hard 上从 66.8 升到 92.4（[2608.26480](https://arxiv.org/abs/2608.26480)） |
| **衡量每个解决任务的 token 数** | harness 的选择让通过率变化 0–8 个点，但每个解决任务的 token 数相差 40 倍（[2607.22585](https://arxiv.org/abs/2607.22585)） |
| **subagent 不是免费的** | 有人为 35B-A3B 模型试了 subagent 和 skill，因为没有收益而放弃了（[2606.09498](https://arxiv.org/html/2606.09498v1)） |

最后一条就是为什么论文里的东西没有一样默认开启。每个想法都放在开关后面，必须先在 hard 套件上胜出。

## 致谢：这些想法从哪来

这里几乎没有新东西。它是其他 harness 和论文里最好的部分，接进 DSH 并测试过。完整列表，包括我拿了什么、放在哪里，在 [research/INFLUENCES.md](../research/INFLUENCES.md)。简短版：

| 来源 | EvenDeeper 拿了什么 |
| --- | --- |
| **Claude Code** | 记忆文件和“记住这个”、todo + 继续执行、先读后改、Grep 选项、权限规则、设置分层 + 文件夹信任、钩子、`.mcp.json`、subagent 预算、分类型的 explore/plan agent + `.claude/agents`、回复风格、桌面应用的任务卡片和措辞、32k 输出上限 |
| **Codex / ChatGPT** | 扇出式网页研究（多个查询，并行读多个网站）、简短带引用的回答、“Searching N websites” 标签行 |
| **Hermes Agent** | 保留任务的压缩、结构化摘要、把旧工具输出替换成存根、停止时验证 |
| **GVS5H**（[2608.26480](https://arxiv.org/abs/2608.26480)） | ledger 协调者：plan/notes 文件、无进展守卫、轮数预算、验证器、收尾者 |
| **Self-Harness**（[2606.09498](https://arxiv.org/html/2606.09498v1)） | 恢复规则和卡住检测器，以及 subagent 帮不了小模型的警告 |
| **2611.22299、AHE** | 停止门，每次停止一项检查 |
| **Scaffold Effect**（[2607.22585](https://arxiv.org/abs/2607.22585)） | 把每个解决任务的 token 数作为主指标 |
| **MCP fetch / Brave / Tavily / Reddit / Playwright 服务器** | 遵守 robots.txt 的分页抓取、无需密钥的搜索提供方、只读 Reddit、带过滤的浏览器 |
| **我自己的 385 个旧会话** | 第 4 节里关于 Windows、编码、故障和 computer use 的修复 |
| **我的小模型规则** | 拆分任务，保持主会话精简：Claude mode 的 coordinate 路由 |

<a id="8-limitations"></a>

## 8. 局限

- **只有一个模型。** 所有结果都基于一个本地 Qwen 量化版。换个模型结果可能反过来。
- **任务数量少。** 15 个和 12 个任务，每个跑 3–5 次。一个任务就是好几个点。区间很宽。
- **第一轮已经过时。** 大部分改动是在它之后落地的。重跑才是真正的检验。
- **任务是我写的。** 它们针对的是我早就知道的失败。hard 套件是在它任何结果出来之前写的，但仍然是我的套件。
- **跑本地模型的 Claude Code 不等于跑 Claude 的 Claude Code。** 它是为 Claude 模型构建和调优的。这个对比隔离的是 harness，不是给产品排名。
- 目前**只在 Windows 上**。一些快照测试只能在 macOS/Linux 上重新录制，已经过时。

<a id="9-whats-next"></a>

## 9. 下一步

| 状态 | 事项 |
| --- | --- |
| 已构建，待 A/B | Claude mode v2：按任务选路由、explore/plan/worker subagent、`.claude/agents` 加载器、带证据守卫的协调者、开关后面的 GVS5H 选项 |
| 已构建，待 A/B | 论文里的机制，每个都默认关闭（393 个测试）：**停止门**（当要求了改动却没有文件变化、改过的文件无法解析，或上一次测试失败且之后什么都没跑时，不让轮次结束；实测：在一次虚假的“完成”之后它给了模型多一步），**恢复规则**（在有东西变化之前，拒绝刚刚失败的那条完全相同的命令），**卡住检测器**（连续 8 步没有新编辑或命令时提醒一次），**带着任务的压缩**（保留原始要求、未完成的 todo 和目标，配一份 9 个标题的结构化摘要），**旧工具输出存根化**（大的旧结果溢出到磁盘，变成一行存根，保留调用/结果配对） |
| 完成 | 网页工具包：SSRF 修复、遵守 robots.txt 和速率限制的分页正文抓取、不需要 DeepSeek 密钥的搜索（SearXNG / Brave / Tavily）、只读 Reddit、加固过的 Playwright 浏览器（可选） |
| 完成 | 通宵运行：带退避的 30 分钟故障预算、杀进程后恢复、注入故障的浸泡测试 |
| 下一步 | 对每个开关在 hard 套件上做 A/B，然后是干净的三方基准 |
| 下一步 | 截图、完整测试运行、Windows 安装程序 exe |

逐层的差距审计在 [research/HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md)。[实验计划](../research/PROJECT.md) · [研究索引](../research/README.zh.md) · [变更日志](../CHANGELOG.md)

<a id="run-it"></a>

## 运行

开发预览版。在 Windows x64 上用 Node 24.22.3、pnpm 11.28.5 和 .NET 10 SDK 测试过。先看[原生依赖](development.zh.md)。

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

加上你的提供方（或者一个本地 OpenAI 兼容服务器），开一个新会话。[EvenDeeper.cmd](../EvenDeeper.cmd) 会重新打开一个准备好的 Windows checkout。第二台电脑请看[便携预览版](../tools/portable/README.zh.md)。

它会以一个 Windows 安装程序 exe 加一个便携 exe 的形式发布。我考虑过把它做成给其他 harness 用的插件，最后决定不做：真正起作用的大部分东西都在循环内部，插件够不着。构建还没签名，所以 SmartScreen 会警告。

要关掉内置的 Windows 桌面控制器，设置 `EVENDEEPER_BACKGROUND_ONLY=1`。shell 命令和插件仍然能碰到你的桌面，所以请用一次性的测试数据。

复现基准测试：

```sh
node research/uat/run.mjs --condition evendeeper --reps 3
node research/uat/report.mjs <base.json> <evendeeper.json>
```

## 东西都在哪

| 文件夹 | 里面有什么 |
| --- | --- |
| [apps](../apps/) | 桌面、网页和 CLI 入口 |
| [packages](../packages/) | agent loop、工具、模型适配器、preset 和 UI |
| [research](../research/) | [取证](../research/forensics/)、[UAT](../research/uat/)、[论文](../research/PAPERS.md)、[致谢](../research/INFLUENCES.md)、[基准](../research/benchmarks/)、[证据](../research/evidence/) |
| [tools](../tools/) | [仪表盘](../tools/dashboard/)和 [Windows 打包](../tools/portable/) |
| [docs]() | 上游架构文档，以及[相对 DSH 的改动](CHANGES-FROM-DSH.zh.md)和[技术参考](TECHNICAL.zh.md) |

EvenDeeper 是一个独立的研究 fork。原始的包标识符、提供方引用、许可证和历史 fixture 在需要的地方予以保留。[MIT 许可证](../LICENSE) · [第三方声明](../THIRD_PARTY_NOTICES.md)
