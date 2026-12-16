<p align="center">
  <img src="packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="112">
</p>

# EvenDeeper

<p align="center">一个 Claude Code 风格的编程 agent harness，适用于任何模型，本地或云端。</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-0078D6">
  <img alt="Node 24" src="https://img.shields.io/badge/node-24-339933">
  <img alt="Status: preview" src="https://img.shields.io/badge/status-preview-orange">
</p>

[English](README.md) | 中文

[为什么](#why-evendeeper) · [功能](#features) · [基准](#benchmarks-at-a-glance) · [快速开始](#quick-start) · [工作原理](#how-it-works) · [文档](#documentation) · [状态](#project-status)

![运行会话中的 EvenDeeper 桌面应用](research/evidence/workspace.png)

<a id="why-evendeeper"></a>

## 为什么是 EvenDeeper

跑在较小模型上的编程 agent 往往停得太早，测试还没过就说“完成”，覆盖从没读过的文件，害你一遍遍敲“继续”。EvenDeeper 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（0.3.0-rc.2）的一个 fork，它把 Claude Code 的循环纪律从提示词里搬进代码：任务列表没做完，agent 就继续干；只改它读过的东西；执行破坏性命令前先问；原地打转时会被抓住。它能对接任何 OpenAI 兼容、Anthropic 或 DeepSeek 端点，包括跑在你自己机器上的模型。这个项目起源于一个问题：“Claude Code 的优势里有多少来自 harness，而不是模型？”，每项改动都在同一个模型上，和原版 harness 以及真正的 Claude Code CLI 做了对比（[研究报告](docs/RESEARCH-REPORT.zh.md)）。

<a id="features"></a>

## 功能

每一项都链接到它在 [docs/TECHNICAL.zh.md](docs/TECHNICAL.zh.md) 里的工程规格。

**把活干完**

- [todo 继续执行](docs/TECHNICAL.zh.md#todo-continuation-stop-gate)：只要还有未完成的 todo 项，这一轮就继续；进展停滞时以阻塞报告结束。
- [计划提醒](docs/TECHNICAL.zh.md#todo-continuation-stop-gate)：多步骤请求在第一次模型调用之前就收到“先做计划”的提醒。
- [停止闸门和需求复查](docs/TECHNICAL.zh.md#todo-continuation-stop-gate)（可选）：什么都没改、改过的文件解析不过、或最后一次测试失败时，停止会被拦下。

**安全**

- [权限规则](docs/TECHNICAL.zh.md#permission-rules)：Claude Code 的 `allow`/`ask`/`deny` 语法，复合 shell 命令拆开逐条筛查，对 push、reset、递归删除和 publish 默认询问。
- [设置分层和文件夹信任](docs/TECHNICAL.zh.md#permission-rules)：`.claude/` 和 `.evendeeper/` 项目设置；不受信任的仓库只能收紧规则。
- [先读后改](docs/TECHNICAL.zh.md#read-before-edit)：没读过或已经变了的文件，编辑会被拒绝。
- [密钥遮蔽和含糊删除确认](docs/TECHNICAL.zh.md#safety-guards)（可选）：工具输出里的 `.env` 值会被遮蔽，“清理一下旧文件”也删不掉你没点名的文件。
- DSH 的[沙箱](docs/architecture.zh.md)，外加网页抓取的 [SSRF 防护](docs/TECHNICAL.zh.md#web)。

**工具**

- Windows 上 [Git Bash 和 PowerShell 并存](docs/TECHNICAL.zh.md#windows-shell)，并修复了 PowerShell 5.1 重定向的 UTF-8 问题。
- [web_research](docs/TECHNICAL.zh.md#web)：在 SearXNG、Brave 和 Tavily 上扇出搜索，并行读页面，返回带引用的段落。
- [浏览器控制](docs/TECHNICAL.zh.md#browser-tools)：在独立 Chrome profile 上运行的 `browser_*` 工具，按站点审批。
- [从 `.mcp.json` 加载 MCP](docs/TECHNICAL.zh.md#mcp)，以及设置里的 `mcpServers`，项目服务器需要审批。
- [repo map](docs/TECHNICAL.zh.md#repo-map)（可选）：把文件和符号的排序大纲放进上下文。
- [Claude Code 钩子](docs/TECHNICAL.zh.md#hooks)和[指令文件](docs/TECHNICAL.zh.md#instructions)（`AGENTS.md`、`CLAUDE.md`、`EVENDEEPER.md`）。

**Claude mode**

- [路由和类型化 subagent](docs/TECHNICAL.zh.md#claude-mode)：每条消息选择 answer、direct 或 coordinate；只读的 `explore` 和 `plan` agent、`.claude/agents` 自定义 agent，以及没有证据就不标记完成的协调者。

**可靠性**

- [宕机重试](docs/TECHNICAL.zh.md#outage-retry)：模型服务器挂掉时最多退避重试 30 分钟。
- [恢复](docs/TECHNICAL.zh.md#headless-budgets)被杀掉的 headless 会话，以及[运行预算](docs/TECHNICAL.zh.md#headless-budgets)（`--max-steps`、`--max-tokens-total`、`--timeout`）。
- 保留动过的文件和上一次失败的[压缩](docs/TECHNICAL.zh.md#compaction)，外加带窗口探测的 32k [输出预算](docs/TECHNICAL.zh.md#output-budget)。
- [循环检测](docs/TECHNICAL.zh.md#loop-control)：编辑/回退和反复失败的打转，逐级升级到拒绝。

**桌面应用**

- 8 种语言的 Claude Code 措辞（[对照表](research/UI-WORDING.md)）、默认展开的任务卡片、通知、保持唤醒，以及[设置对齐清单](research/SETTINGS-PARITY.md)里的其余项目。Claude Code 风格的橙色点缀进行中。

**基准**

- [基准测试框架](docs/TECHNICAL.zh.md#benchmark-harness)：隔离运行、隐藏评分器、部分得分、Wilson 区间，以及从小型行为检查到 Blender、UI/UX 和广度任务的八个套件。

<a id="benchmarks-at-a-glance"></a>

## 基准速览

每组对比都在每个 harness 下跑同一个本地模型（`qwen4-abliterated-nvfp4`，Qwen4-35B-A3B），每次运行一个全新的 git 仓库，由脚本评分。

| 对比 | 原版 DSH | EvenDeeper | Claude Code CLI |
| --- | ---: | ---: | ---: |
| 行为 UAT，15 个任务，各跑 5/5/3 次（通过率，95% Wilson） | 73%（62–82） | **92%（84–96）** | 93%\* |
| 仿基准任务，12 个任务 × 3 次 | 35/36 | 36/36 | 36/36 |
| [复杂套件](research/evidence/complex/)，8 个带隐藏测试的长任务，各跑 1 次（通过 / 平均得分） | 5/8 / 81% | **6/8 / 93%** | 6/8 / 86% |
| 复杂套件，每个解出任务的新 token | 81,763 | **48,768** | 未记录 |
| 注入宕机、切断流和杀进程的[通宵浸泡测试](research/soak/README.zh.md) | 旧重试策略 22 秒后挂掉 | 4/4 次通过 | — |

\*Claude Code 的行为测试被它自己的配置发现机制污染了；见[为什么作废](docs/RESEARCH-REPORT.zh.md#57-is-the-claude-code-comparison-even-clean)。行为测试上 EvenDeeper 比 DSH 高 18.7 个点（按用例 bootstrap 95% CI 5.3 到 33.3）。任务数少，所以区间很宽。

仍在运行：一个两次重复的困难 + 复杂矩阵（第一组跑完的结果：EvenDeeper 81% 对需求复查开关 65%，各 52 次运行，所以那个开关保持关闭），以及前沿、Blender、UI/UX 和广度套件。完整结果、方法和注意事项：[研究报告](docs/RESEARCH-REPORT.zh.md#5-results)和[调优日志](research/TUNING.md)。

<a id="quick-start"></a>

## 快速开始

<a id="run"></a><a id="run-from-source"></a>

### 前置条件

- Windows x64（目前唯一测试过的平台）
- Node 24.22.3 或更高、pnpm 11、.NET 10 SDK 和 Git；见[原生依赖](docs/development.zh.md)
- 可选：Git for Windows，用于 `bash` 工具

### 安装和运行

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

在应用设置里添加提供方，然后开始一个会话。[EvenDeeper.cmd](EvenDeeper.cmd) 会重新打开一个准备好的 Windows 检出；第二台电脑见[便携预览版](tools/portable/README.zh.md)。

### headless

```sh
pnpm dsh headless "run the tests and fix what fails"
pnpm dsh headless --max-steps 40 --timeout 30m --json "add a --verbose flag to the CLI"
```

到达预算上限时，运行会打印 Done / Remaining / Findings 报告并以 1 退出；`--session-id <id>` 恢复一个会话。全部参数：[CLI 参考](docs/cli-help.zh.md#dsh-headless)。

### 配置模型

- **DeepSeek：** 设置 `DEEPSEEK_API_KEY`；base bundle 的 DeepSeek 路由会读取它。
- **本地 OpenAI 兼容服务器**（llama.cpp、vLLM、LM Studio 之类）：复制 [basalt.patch.yml](research/uat/basalt.patch.yml)，设置 `baseURL`、模型 `id` 和 `contextWindow`，然后用 `--patch` 传入，或者放进 `~/.dsh/cordis.patch.yml`。
- **Anthropic 或其他云端 API：** 按 [llm-pi-ai README](packages/llm/llm-pi-ai/README.zh.md) 里的示例加一条 `apiKeyEnv: ANTHROPIC_API_KEY` 的提供方路由，或者在桌面端设置里添加。

### 可选：本地网页搜索

`web_search` 和 `web_research` 需要一个搜索提供方。在本地跑 SearXNG（[安装说明](research/SEARXNG.md)）并传入 [searxng.patch.yml](research/uat/searxng.patch.yml)，或者设置 `BRAVE_API_KEY` 或 `TAVILY_API_KEY`。

<a id="how-it-works"></a>

## 工作原理

DSH 里的一切，包括 agent loop，都是由 YAML patch 文件里的行来配置的 [Cordis](docs/cordis-primer.zh.md) 插件。EvenDeeper 主要是新插件和新行：拒绝工具调用的 guard（后面的监听器撤销不了），挂在 loop 的 pre-step、工具后和 turn-stopping 事件上的监听器，以及每个基准条件一个小小的 overlay 文件。[技术参考](docs/TECHNICAL.zh.md)逐步讲解 loop、EvenDeeper 挂接的每个事件，以及每个机制的算法、默认值、失败模式和测试。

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

<a id="inspired-by-and-built-from-scratch"></a>

## 借来的与从零做的

EvenDeeper 大部分是在改造别的 harness 和论文里的想法；[完整表格](docs/TECHNICAL.zh.md#inspired)写明了每个原版做什么、改了什么。

| 来源 | EvenDeeper 拿了什么 |
| --- | --- |
| Claude Code | todo 继续执行、先读后改、权限规则、设置分层和信任、钩子、`.mcp.json`、subagent 上限、类型化 agent、Git Bash、32k 输出上限、桌面端措辞 |
| Claude in Chrome | 按站点审批的浏览器工具 |
| Codex 和 ChatGPT | 扇出式网页研究，返回带引用的段落 |
| Hermes Agent | 保留任务的压缩、结构化摘要、旧工具输出换存根、停止时验证 |
| 论文：AHE [2604.25850](https://arxiv.org/abs/2604.25850)、[2611.22299](https://arxiv.org/html/2611.22299v1)、Self-Harness [2606.09498](https://arxiv.org/html/2606.09498v1)、GVS5H [2608.26480](https://arxiv.org/abs/2608.26480)、Scaffold Effect [2607.22585](https://arxiv.org/abs/2607.22585) | 停止闸门、恢复规则和停滞检测、账本协调者、每个解出任务的 token |
| Aider | repo map |
| MCP fetch、Brave 和 Tavily 服务器 | 带 robots.txt 的分页 fetch、开放的搜索提供方 |

从零做的，每一项都来自一个测量到的失败（[完整表格](docs/TECHNICAL.zh.md#from-scratch)）：打转检测、宕机预算重试和浸泡测试框架、停止闸门的需求复查、密钥遮蔽、含糊删除确认、PowerShell 5.1 的 UTF-8 重定向、Git Bash 沙箱闸门、Claude mode 的路由和精简开关、启动路径缓存，以及带前沿、Blender、UI/UX 和广度套件的基准测试框架。详细致谢：[research/INFLUENCES.md](research/INFLUENCES.md)。

<a id="documentation"></a>

## 文档

| 文档 | 内容 |
| --- | --- |
| [技术参考](docs/TECHNICAL.zh.md) | 架构、agent loop、每个机制、基准测试框架 |
| [相对 DSH 的改动](docs/CHANGES-FROM-DSH.zh.md) | 每项改动的默认值、文件和验证方式；移植和合并上游 |
| [研究报告](docs/RESEARCH-REPORT.zh.md) | 最初的问题、取证、方法、全部结果、意外、论文、局限 |
| [致谢](research/INFLUENCES.md) | 每个想法从哪来 |
| [调优日志](research/TUNING.md) | 基准测试期间试过的每项 harness 改动，前后对比 |
| [基准](research/benchmarks/)和 [UAT 用例](research/uat/) | 脚本、套件和原始证据 |
| [架构](docs/architecture.zh.md) | 上游 DSH 的架构图 |

<a id="project-status"></a>

## 项目状态

EvenDeeper 是一个开发预览版，只在 Windows x64 上测试过。构建没有签名，所以 SmartScreen 会警告。它会以 Windows 安装包加便携 exe 的形式发布；做成给别的 harness 用的插件包这条路考虑过并放弃了，因为大部分收益都在 loop 内部。设置 `EVENDEEPER_BACKGROUND_ONLY=1` 可以关掉内置的 Windows 桌面控制器；shell 命令和插件仍然可能碰到你的桌面，所以请用一次性的测试数据。

下一步：跑完基准矩阵，在留出的套件上给每个可选开关做 A/B，跑干净的三方对比（上游 DSH、Claude Code、EvenDeeper），然后打包安装程序。研究路线图在[报告第 9 节](docs/RESEARCH-REPORT.zh.md#9-whats-next)。

<a id="contributing"></a>

## 参与贡献

见 [CONTRIBUTING.zh.md](CONTRIBUTING.zh.md)。agent 和文档约定在 [AGENTS.md](AGENTS.md) 和 [docs/AGENTS.md](docs/AGENTS.md)。

<a id="license-and-credits"></a>

## 许可证和致谢

[MIT](LICENSE)。EvenDeeper 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的一个独立研究 fork；原始的包标识符、提供方引用、许可证和历史 fixture 在需要的地方予以保留。[第三方声明](THIRD_PARTY_NOTICES.md)。
