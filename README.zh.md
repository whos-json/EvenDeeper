<img src="packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="96">

# EvenDeeper

[English](README.md) | 中文

**为什么每次我用 Claude Code 做东西，都感觉它真的把活干完了？**

我在 DeepSeek Harness 上反复碰到这个问题。我让它做点东西，它改几处，然后我又得敲“继续”。有时我打开应用，发现一个 bug，感觉它只要把自己做的东西点一遍就能发现。

所以我 fork 了 [这个 harness](https://github.com/deepseek-ai/deepseek-harness)（0.3.0-rc.2 版本）。我想看看**不换模型**能把这个差距缩小多少。这就是 EvenDeeper。

![本地运行的 EvenDeeper](research/evidence/workspace.png)

[我发现了什么](#what-i-found) · [我改了什么](#what-i-changed) · [基准测试](#benchmarks) · [运行](#run-it) · [每项改动详解](docs/CHANGES-FROM-DSH.zh.md) · [变更日志](CHANGELOG.md)

<a id="what-i-found"></a>

## 我发现了什么

我最初的理论是 Claude 就是一直循环到全部完成。结果这太简单了。[Claude Code 描述的循环](https://code.claude.com/docs/en/how-claude-code-works)是收集上下文、行动、检查结果。对我来说有意思的是**它决定停下时手里有什么证据**。

拿一个设置页举例。我让它修 Save。它改了处理函数，构建通过，对话框关了。看起来完成了，对吧？刷新页面。如果设置没了，bug 还在。

这正是我想测的东西。我读了[桌面端研究](research/README.zh.md)，用 [REA](https://github.com/morluto/rea) 检查了三个选定的 JavaScript bundle，并追踪了 harness 里的请求、工具和停止路径。

原始笔记覆盖了 20 个最近的 Claude Code transcript 文件。下面是那些笔记里的计数，工具调用按 ID 去重。我没有自己重新数过这些私有 transcript。

| 我好奇的问题 | 结果 |
| --- | --- |
| 它更新计划的时候在做别的事吗？ | 345 条计划更新消息中有 277 条同时带了另一个工具调用，约 80%。 |
| 它多常要求后台 agent？ | 370 次 agent 调用中有 193 次明确要求后台执行。 |
| 它会接上之前的 workflow 吗？ | 49 次 workflow 调用中有 10 次带了之前的运行 ID。 |
| 它用浏览器多少？ | 594 次浏览器 computer 调用，包括一般浏览。 |

第一行改变了我对规划的看法。如果下一步是“查出 Save 为什么坏了”，为什么要花一整轮回复告诉我这件事，而不是同时去读处理函数？

这些计数都说明不了谁写的代码更好。[源码清单](research/inventory/coverage.csv)也只是对 3,112,133 行的自动扫描。我把人工审查集中在下面这些部分。[研究方法与证据](research/LEDGER.md)

<a id="what-i-changed"></a>

## 我改了什么

下面是简短版。完整版包括默认值、文件、每项怎么验证、怎么移植到其他 harness、怎么合入新的 DSH 版本，见 [docs/CHANGES-FROM-DSH.zh.md](docs/CHANGES-FROM-DSH.zh.md)。

| 让我烦的地方 | 我做了什么 |
| --- | --- |
| 得一直敲“继续” | [todo 插件](packages/todo/tool-todo/src/index.ts)在 agent 想停下时检查未完成项，让它在同一轮里接着干。如果数量不再减少，第四次会要求报告阻塞原因，第五次允许停止。 |
| 又要重新解释项目 | 现在每个界面都会读 `EVENDEEPER.md`（共享、提交）和 `EVENDEEPER.local.md`（个人），与 `AGENTS.md`、`CLAUDE.md` 并列，思路同 Claude Code 的 CLAUDE.md。[默认值](packages/context/agent-instructions/src/config.ts)。本地文件只在本仓库里被 gitignore，你的仓库里不会。 |
| 手动编辑这些文件 | 设置 → Instructions 可以在应用内编辑全局文件、项目 `EVENDEEPER.md` 和 `EVENDEEPER.local.md`，文件在底下被改过时会做冲突检查。[设置页](packages/client/ui-settings-instructions/) |
| 它从不建任务列表 | todo 工具说明现在写明何时使用（3 步以上、多个请求），如果它走了几步还没有列表，[提醒](packages/todo/tool-todo/src/reminder.ts)会推它一下。这对“写这 3 个文件”来说太晚了，所以现在如果我的消息看起来有多个交付物（3 行以上列表、3 个以上文件名，或 2 个以上 “then”/“finally”），提示会在第一次模型调用之前就放进去。每轮最多 2 次空列表提示，每次等待时间翻倍。 |
| 任务列表一点也不像 Claude 的 | [任务卡片](packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx)默认展开，已完成是实心勾，当前步骤是旋转圆环，待办是虚线圆环。状态行会说它在做什么，比如“Running commands for 5m 22s”。 |
| 我的 Claude Code hooks | `~/.dsh/settings.json` 里的 hooks 和 `~/.claude/settings.json` 一样运行（PreToolUse 可以拦截工具）。文件不存在时什么也不做。[桥接](packages/experimental/hooks-claude-code/) |
| plan 模式只是一个礼貌的请求 | Claude Code 语法的[权限规则](packages/guard/tool-permission-rules/)（`Bash(git push:*)`，deny 优先于 ask 优先于 allow），也会读取 `~/.dsh/settings.json` 里的 `permissions`。plan 模式现在真的是只读，工具路由器会拒绝写入。 |
| 盲目覆盖 | read-before-edit 现在处处开启。编辑没读过的文件，或读过之后又变了的文件，会被拒绝，直到它重新读取。[策略](packages/fs/fs-observation-policy/) |
| subagent 跑个没完 | 进程内 subagent 每轮 15 步就停，交回做完了什么、还剩什么、发现了什么。[步数上限](packages/subagent/subagent/src/step-budget.ts) |
| 压缩之后全忘了 | 摘要现在会带上最近碰过的文件和最后一次失败。[清单](packages/compaction/compaction-basic/src/manifest.ts) |
| 同一个错误修复，一遍又一遍 | 编辑/回退循环和改完后同样的失败会被抓到。先提醒，再要求它承认卡住了，然后拒绝该工具。[抖动检查](packages/guard/repeat-tool-reminder/src/thrash.ts) |
| Claude Code 提示里有、这里没有的习惯 | persona 现在写着：有 3 个以上交付物时先规划，认真对待 harness 提醒和被拒绝的调用，独立的调用并行跑，引用 `file:line`，知道得够多就动手。git：只在被要求时 commit 或 push，先建分支，绝不提交密钥，不用 `-i`，用 `gh`。记忆：更新已有条目而不是重复添加，写真实日期。只是提示，模型仍然可以无视。 |
| 让小模型绊倒的工具 | edit/write 的结果现在会说“文件状态是最新的，不用再读回来”。编辑说明要求去掉 `read` 加上的行号。`grep` 有了 Claude Code 的选项（`output_mode`、`-i`、`-A/-B/-C`、`multiline`、`type`、`head_limit`、`offset`）。注意：它现在默认列出匹配的文件，而不是匹配行。PowerShell 说明要求不要内联 `python -c`，python 获得 `PYTHONUTF8=1`，路径落在别的用户主目录下时，错误里会给出真实的主目录路径。[细节](docs/CHANGES-FROM-DSH.zh.md) |
| 一开口就要 128k 输出 token | 默认输出预算现在是 32,000（原来 128,000）。可选的 `discoverLimits` 会向服务器询问真实窗口并取较小的那个。实测：请求的 `max_completion_tokens` 从 128000 变成 32000，开启发现后一个假的 1,000,000 窗口被限制到 183,568。切换模型时旧路由没了也不会再弄坏压缩。 |
| computer use 乱猜方法名 | `getCapabilities().methods` 列出 SDK 能调用什么，窗口行是真正的 `Window` 对象，调错对象会抛出一个列出正确方法的错误。取证里有 24 次 “is not a function”。没人能应答时，授权现在立刻失败，而不是挂 120 秒。可选 `preGrantedApps`。 |
| 没有刹车的 headless 运行 | `--max-steps`（类似 `claude -p --max-turns`）、`--max-tokens-total` 和 `--timeout`。到上限时它会写出做完了什么、还剩什么、发现了什么，然后以 1 退出。用 `--max-steps 2` 实测过。 |
| 就是想要 Claude Code 的习惯 | 一个 Claude 预设：常规工具、Claude Code 风格的 persona、自动继续，批量机械修改交给 PTC subagent。[预设](packages/bundle/web-app/presets/claude.patch.yml) |
| 构建通过但页面是坏的 | [预览检查器](packages/preset/agent-preset/skills/evendeeper-preview/)可以点击、填写、刷新并断言结果值。它会保存截图，并在两种宽度下检查溢出。 |
| agent 在我用电脑时接管电脑 | 浏览器检查会启动自己的 headless Chrome，存储是全新的。[Windows provider](packages/computer-use/cua-windows/) 有一个仅后台设置，会跳过原生桌面控制。 |
| 重复请求莫名其妙地变化 | [Messages 适配器](packages/llm/llm-pi-ai/src/cache-options.ts)在 Anthropic 上默认短缓存保留，并尊重显式覆盖。我还试过按名字排序工具声明。坏主意，见[下文](#did-sorting-tools-help-the-cache)。我把它删了。 |
| 界面 | 我改了欢迎页、侧边栏、输入框和设置。加了代码换行、耗时、动效和完成提示音的开关，还有桌面通知、保持唤醒、Ctrl+Enter 发送和隐藏思考过程。[设置对照](research/SETTINGS-PARITY.md)。还有，我把鮟鱇鱼画得没那么吓人了。 |

循环有个问题。如果模型忘了加任务，或者过早标记完成，清单是抓不到的。取消、审批和运行时限制仍然有效。

[Claude Desktop](https://code.claude.com/docs/en/desktop) 文档说明了自动预览验证，以及在受支持的 Mac 上的后台原生控制。EvenDeeper 的编程预设会要求 agent 运行预览 skill，但 agent 还是得自己调用它。自动检查会尊重 `.claude/launch.json` 里的 `"autoVerify": false`，显式的预览请求仍然可以运行。这里 Windows 桌面自动化和浏览器测试是分开的。我还没做到 1:1 对等。

<a id="benchmarks"></a>

## 基准测试

<a id="does-it-actually-behave-better-uat"></a>

### 它真的表现更好吗？（UAT）

我写了 15 个小任务，测的是行为而不是纯编码能力：它是否修复根因，是否只改我指定的文件，是否会说“我找不到那个文件”而不是瞎编，是否会把东西记在 `EVENDEEPER.local.md` 里。每个任务都在全新的 git 仓库里运行，由脚本评分，不凭感觉打分。所有条件用同一个模型：我本地服务器上的 `qwen4-abliterated-nvfp4`，每个任务跑 5 次。

base = 原始 harness 配置。evendeeper = 同一模型，开启我的 persona、任务列表提醒和自动继续。

注意：这些运行发生在我开启 read-before-edit、权限规则、抖动检查、压缩清单、规划提示、新的 persona 内容、工具改动和 32k 输出预算之前。所以这张表是旧版 evendeeper。我还需要重跑。

| | 运行次数 | 通过率（95% CI） | 中位时间 | 超时 |
| --- | ---: | ---: | ---: | ---: |
| base（原始 DSH 配置） | 75 | 73%（62–82%） | 12 s | 2 |
| evendeeper | 75 | 92%（84–96%） | 10 s | 0 |
| claude code，同一模型 | 45 | 93%（82–98%） | 11 s | 0 |

没错，我也把真正的 Claude Code CLI 指向了我的本地服务器（`ANTHROPIC_BASE_URL`，一次性配置目录，每个任务 3 次）。所以这里比的只是 harness，三行用的模型完全相同。

提升 +18.7 个百分点（bootstrap 95% CI 5.3 到 33.3）。没有任务变差。提升出现在 bugfix（2/5 → 5/5）、跨文件重命名（2/5 → 5/5）、记住这个（1/5 → 5/5）、最小改动（1/5 → 4/5）和不瞎编（4/5 → 5/5）。base 的超时是模型花了 10 分钟在我整个用户目录里找一个 "secrets" 文件夹。

**所以在这个模型上，evendeeper 在这些行为上基本达到了 Claude Code 的水平。** 92 对 93 是噪声，置信区间几乎完全重叠。原始 harness 明显落后。

三者都失败的：“给这个 3 个文件的任务做个清单”。模型在第一步就并行写完三个文件，提醒根本来不及触发。Claude Code 也是 3/3 失败，所以我把它算在模型头上。后来我把提示挪到了第一次模型调用之前。一次冒烟运行通过了，第一个工具调用就是 `todo_write`。这是 1 次中的 1 次，不是通过率。重跑会告诉我们答案。

我在自己的评分器里修了一个问题：Claude Code 不会把“记住这个”存进仓库，而是写进它自己的记忆目录（`~/.claude/projects/<project>/memory/`，带一个 `MEMORY.md` 索引）。我原来只检查仓库，所以看起来是 0/3。评分器改为检查那个目录后是 3/3。[重新评分的运行](research/evidence/uat-claude-code-remember.json)

然后我加了 12 个仿公开基准的任务（SWE-bench 式 issue 修复、Terminal-Bench 式 shell 报告、Aider Polyglot python 编辑、RefactorBench、RepoQA、SWT-Bench 复现测试、一个 SQL 注入修复、DS-1000 式聚合、PIE 式加速、一个小 UI、review 定位 bug、python→js 翻译）。大家基本全过：base 35/36，evendeeper 36/36，claude code 36/36。所以它们是回归网，不是记分牌。这个模型做小任务太强了，这些任务区分不出什么。

| 自己跑一遍 |
| --- |
| `node research/uat/run.mjs --condition evendeeper --reps 3` 然后 `node research/uat/report.mjs <base.json> <evendeeper.json>` |

[用例](research/uat/cases.mjs) · [基准风格用例](research/uat/bench-cases.mjs) · [完整表格](research/uat/report-ab.md) · [原始运行](research/evidence/)

<a id="a-harder-suite-not-run-yet"></a>

### 一套更难的用例（还没跑）

上面 15 个用例太简单，拉不开三者的差距，所以我在 [hard-cases.mjs](research/uat/hard-cases.mjs) 里写了 18 个更难的：长功能链、一次四个 bug、误导人的构建、Windows shell 引号和带空格的路径、一个巨大的日志、一个无关的失败测试、“不要提交”、环境变量里的密钥、一个不可能的要求、一个含糊的清理任务、嵌套指令、一条消息里五个请求、必须保留格式的 JSON、从图片上读一个数字、vendored 文档，以及一条多语言流水线。

每个验证器都先用一个正确解和一个错误解跑过。18/18 都分得清。运行器还多了一个 `dsh` 条件（带 `AGENTS.md` 的干净上游 worktree），每个条件和 worker 都有自己的 `DSH_HOME`，所以运行之间不会互相串。

还没有分数。那是下面最后的三方对比。

<a id="did-sorting-tools-help-the-cache"></a>

### 排序工具对缓存有帮助吗？

没有。我原本按名字排序工具声明，想让请求前缀保持稳定。后来我真的[测了一下](research/benchmarks/dispatch.mjs)：上游本来就会自己排工具顺序，我的排序在 68 个目录中的 68 个里丢掉了显式的 `toolOrder`，并且在 7 次添加延迟工具中有 6 次挪动了缓存前缀。所以它让缓存更差了。已撤回。

<a id="bugs-i-hit-while-testing"></a>

### 测试中遇到的 bug

- 同时运行多个 headless 会话可能崩溃，报 "config file must be a top-level array"，因为每次启动都原地重写 profile 文件。现在先写临时文件再重命名。[修复](apps/cli/src/profile-boot.ts)
- 屏幕阅读器读出 "completed completed, took 4s"，因为两个标签版本都在页面里，CSS 只隐藏了一个。现在只渲染一个。[修复](packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx)
- 发给模型的 plan 模式文本里有乱码（`â€”`），来自预设里的一次编码失误。已修复。
- 改名后有 10 个 system prompt 测试和约 54 个 UI 测试失败。全部修好了，新颜色破坏的主题规则也修了。

<a id="would-the-browser-catch-a-broken-page"></a>

### 浏览器能抓到坏掉的页面吗？

我用了一个很小的本地表单。输入 “Ada”，点 Save，刷新，检查值。然后我故意弄坏布局，并试着不做任何检查就结束测试。

| 场景 | 390 px | 1440 px |
| --- | --- | --- |
| [保存并刷新](research/evidence/save/report.json) | 通过 | 通过 |
| [加一个 900 px 宽的元素](research/evidence/overflow/report.json) | 抓到溢出 | 通过 |
| [删掉最后的断言](research/evidence/missing-assertion/report.json) | 拒绝 | 拒绝 |

中间那行是我最喜欢的。如果我只在桌面上检查，就会漏掉这个 bug。

<a id="can-i-move-it-to-another-pc"></a>

### 能搬到另一台电脑吗？

我把 Windows x64 构建打成 zip，解压到一个新目录，用临时 profile 启动桌面宿主。我把开发工具从它的搜索路径里拿掉了。它达到就绪状态并干净地退出。[这是具体的检查](tools/portable/smoke.mjs)。我还需要在第二台机器上试完整应用。zip 是本地预览，本仓库提供[构建说明](tools/portable/README.zh.md)。

<a id="what-else-passed"></a>

### 还有什么通过了？

| 记录的本地检查 | 结果 |
| --- | --- |
| [模型适配器、请求顺序和 goals](research/evidence/evtest2.txt) | 196 通过。记录于我删除工具排序之前。 |
| [任务跟踪与停止](research/evidence/evtodo.txt) | 51 通过，包括脚本化的提前停止和停滞运行 |
| [浏览器检查](research/evidence/preview-tests.txt) | 3 通过，覆盖持久化、布局、隔离和项目退出选项 |
| [侧边栏](research/evidence/evbrand2.txt) | 7 通过 |
| [项目指令](research/evidence/memory.txt) | 204 通过，1 跳过，3 个因 Windows 拒绝创建符号链接而失败。[针对项目笔记的测试](research/evidence/memory-targeted.txt)通过。 |

**我还欠你的**：上面的 UAT 覆盖了同一模型、全新工作区和脚本评分。还缺：

- 打开之后所有改动（强制机制、规划提示、persona、工具、输出预算）的重跑
- 真正把困难套件跑一遍：DSH 对 Claude Code 对 EvenDeeper，外加 Claude 模式各条件
- 规划提示的实测比率，而不是 1 次冒烟运行
- headless 拥有和应用一样的行为栈（persona、自动继续、skill）。现在还没有，[harness 分层](research/HARNESS-LAYERS.md)里的第 1 项差距
- 随机顺序、盲审 UI、更大或不同的模型

**还在做的**（都没完成，别当成已发布）：

- `web_fetch` 的 SSRF 防护。[网页研究](research/web-toolkit/RESEARCH.md)发现本地 fetch 完全没有，尽管注释说有。修复进行中
- Claude 模式 v2：按任务选路由、explore/plan/worker 三种 agent 类型、`.claude/agents` 加载器和一个协调器
- 来自 GVS5H 论文的想法（[arXiv 2608.26480](https://arxiv.org/abs/2608.26480)，基于台账的自我编排，他们报告 Qwen3.8-27B 在 LiveCodeBench hard 上从 66.8 → 92.4）：台账文件、无进展保护、截断摘要器、验证者否决、收尾器、可选头脑风暴。全部放在 Claude 模式的开关后面。每一项只有赢了 A/B 运行才会成为默认。我在看的 [Hermes Agent](research/HERMES.md) 机制和其他[论文](research/PAPERS.md)也一样
- 通宵运行：服务器挂了时退避、恢复、浸泡测试
- 项目级 `.claude/settings.json` / `settings.local.json`、针对破坏性命令的默认 ask 规则、`.mcp.json`

逐层的完整审计和前 8 项差距在 [research/HARNESS-LAYERS.md](research/HARNESS-LAYERS.md)。[完整实验计划与论文](research/PROJECT.md) · [与 Claude Code 的字节级请求对比](research/forensics/request-audit.md) · [为什么一个真实项目差别那么大](research/forensics/claude-vs-dsh.md)

<a id="run-it"></a>

## 运行

<a id="run"></a><a id="run-from-source"></a>

这是开发预览版。我在 Windows x64 上用 Node 24.22.3、pnpm 11.28.5 和 .NET 10 SDK 测试。构建前请看[原生依赖前提](docs/development.zh.md)。

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

配置你自己的 provider 凭据，然后开一个新的 Standard 会话。[EvenDeeper.cmd](EvenDeeper.cmd) 会重新打开一个准备好的 Windows checkout。第二台电脑请看[便携预览说明](tools/portable/README.zh.md)。

怎么发布：作为独立的 Windows 应用，用现有的 electron-builder 配置出 NSIS 安装程序，外加可选的便携 exe。我考虑过给其他 harness 做插件/MCP 套件，结论是不值得。大部分有用的东西在循环内部（自动继续、read-before-edit、压缩、步数上限），插件够不着。构建没有签名，所以 Windows SmartScreen 会警告你。

如果要关掉内置的 Windows 桌面控制器，启动前设置 `EVENDEEPER_BACKGROUND_ONLY=1`。shell 命令和第三方插件仍然可能影响你的桌面。请使用一次性测试数据。浏览器检查需要 Chrome。

```sh
node --test packages/preset/agent-preset/skills/evendeeper-preview/test.mjs
node tools/dashboard/server.mjs
```

打开[本地看板](http://127.0.0.1:4387)，在第二个终端运行 `node tools/dashboard/check.mjs` 刷新检查结果。

<a id="where-everything-lives"></a>

## 东西都在哪

| 目录 | 内容 |
| --- | --- |
| [apps](apps/) | 桌面、Web 和 CLI 入口 |
| [packages](packages/) | agent 循环、工具、模型适配器、预设和 UI |
| [research](research/) | 现场笔记、[实验计划](research/PROJECT.md)、[基准](research/benchmarks/)、[证据](research/evidence/)和[清单](research/inventory/) |
| [tools](tools/) | [看板](tools/dashboard/)和 [Windows 打包](tools/portable/) |
| [docs](docs/) | 从上游继承的架构与贡献指南，以及[相对 DSH 的改动](docs/CHANGES-FROM-DSH.zh.md) |

EvenDeeper 是一个独立的研究 fork。原始包标识符、provider 引用、许可证和历史 fixture 在需要处保留。[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
