# Claude Code Desktop 如何协调工作

[English](README.md) | 中文

**研究简报 · 2026 年 12 月 15 日**
Windows · Claude Desktop 19.9903.1 · Claude Code 2.1.345 · DeepSeek Harness 0.3.0-rc.2

最重要的发现是 Desktop 把模型的决策与应用状态连接得有多紧密。模型可以在启动任务的同时更新可见计划，在浏览器中检查一次编辑的效果，并提出由 Desktop 对照当前工作区检查的下一步行动。DeepSeek Harness（DSH）已经提供了许多相同的构件。

<a id="where-this-research-went"></a>
## 这项研究的后续

本简报早于 fork 的 Claude Code 对等工作。当前状态：

- 每项改动、默认值、文件和验证方式：[docs/CHANGES-FROM-DSH.zh.md](../docs/CHANGES-FROM-DSH.zh.md)。
- 行为 UAT：15 个脚本化用例，每次运行使用全新 git 仓库，所有条件使用同一个本地模型，每个用例 5 次（Claude Code 为 3 次）（[用例](uat/cases.mjs)、[运行器](uat/run.mjs)、[报告](uat/report-ab.md)）。通过率：base 73%（95% Wilson 62–82%），EvenDeeper 92%（84–96%），同一模型上的 Claude Code CLI 93%（82–98%）。这些运行早于 read-before-edit、权限规则、抖动检测、压缩清单、规划提示、persona 新增内容、工具表面改动和 32,000 token 的默认输出。重跑待进行。
- 同一任务上与 Claude Code 的请求级对比：[forensics/request-audit.md](forensics/request-audit.md)。长期项目对比及 harness 因素：[forensics/claude-vs-dsh.md](forensics/claude-vs-dsh.md)。
- 列出前 8 项差距的 harness 分层审计：[HARNESS-LAYERS.md](HARNESS-LAYERS.md)。
- 困难基准套件，18 个用例，验证器已针对正确解和错误解检查过，尚未打分：[uat/hard-cases.mjs](uat/hard-cases.mjs)。
- 网页工具包研究，包括本地 `web_fetch` 缺少 SSRF 防护这一发现（修复进行中）：[web-toolkit/RESEARCH.md](web-toolkit/RESEARCH.md)。
- 发布前要做 A/B 测试的想法：[HERMES.md](HERMES.md)（Hermes Agent 的长时运行机制）和 [PAPERS.md](PAPERS.md)（九篇 harness 论文）。
- 每个借来的想法的来源（Claude Code、Codex 和 ChatGPT、Hermes Agent、论文、MCP 服务器）：[INFLUENCES.md](INFLUENCES.md)。
- [证据台账](LEDGER.md) · [能力研究](CAPABILITIES.md) · [设置对照](SETTINGS-PARITY.md)

<a id="follow-one-request-through-the-system"></a>
## 跟随一个请求走完系统

假设用户要求修复一个保存后仍不关闭的设置对话框。

1. **启动会话。** Desktop 启动一个独立的 Claude Code 进程。打包的启动器对消息和控制请求使用双向 JSON 流。会话可以接收额外指令、可用工具、权限回调和 hooks。[SDK 客户端源码](https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/client.py)
2. **计划与调查同时进行。** 对于编辑和多命令任务，Desktop 指示模型把初始计划与第一个工作调用配对。运行时搜索项目时，它可以显示“追踪保存处理函数”。计划处理器会校验步骤引用并解释无效的更新。
3. **保持工作上下文聚焦。** agent 可以检索特定文件、按需发现工具，并委派一个独立调查。subagent 可以返回关于保存 API 的发现，而它的搜索历史留在父对话之外。[上下文工程](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [Subagents](https://code.claude.com/docs/en/sub-agents)
4. **观察结果。** 编辑处理函数后，agent 可以打开运行中的应用，保存一个设置，检查对话框是否关闭，再刷新确认持久化。每次观察都可能改变下一步行动。[Desktop 预览](https://code.claude.com/docs/en/desktop#preview-your-app)
5. **结束本轮。** Desktop 在符合条件的轮次要求结构化回顾。其处理器可以拒绝不可用的建议，例如在没有新编辑时建议提交。配置的 Stop hook 可以另外要求继续工作。仅凭回顾无法确认保存成功。[Hooks](https://code.claude.com/docs/en/hooks)

<a id="what-the-local-traces-showed"></a>
## 本地 trace 显示了什么

样本覆盖了检查时最近修改的 20 个顶层 Claude Code transcript 文件。工具调用按 ID 去重。计数衡量的是记录下的活动，不能说明任务成功或相对 DSH 的速度优势。

| 观察 | 意义 |
|---|---|
| 345 条包含计划更新的消息中，277 条同时包含另一个工具调用 | 约 80% 把进度汇报与另一项操作配对。有一条消息包含两次计划调用。 |
| 370 次 Agent 调用，193 次明确要求后台执行 | 委派经常是异步的。 |
| 6 个文件中的 49 次 Workflow 调用，10 次带有之前的运行 ID | 样本包含恢复之前编排的请求。 |
| 594 次浏览器 computer 调用 | agent 有与渲染页面交互的途径。计数包括一般浏览活动。 |
| 17 个压缩边界和 155 条已编辑文件更新记录 | 会话历史记录了上下文缩减以及对先前编辑过的文件的更改。 |

本地设置注册了 16 种 hook 事件类型。它们的存在并不说明测试被强制执行。包检查和保存的 trace 也无法解答服务端路由和隐藏的评估行为。

<a id="the-deeper-mechanism-executable-workflows"></a>
## 更深层的机制：可执行的 workflow

Claude Code 可以生成一个 JavaScript 程序来协调多个 agent。对于大规模迁移，程序可以分发独立审查、收集经过 schema 校验的结果、对发现分组，并交给实现步骤。重新启动时，符合条件的已完成调用可以复用保存的结果。协调对话可以专注于决策和例外。[动态 workflow 与重放](https://code.claude.com/docs/en/workflows)

样本中，33 次调用提供了内联脚本，16 次引用了脚本文件。全部 49 次调用中，45 次返回时没有工具错误标记。编排调用成功后，仍需对产出的软件做独立检查。

<a id="what-transfers-to-deepseek-harness"></a>
## 哪些可以迁移到 DeepSeek Harness

| 能力 | Claude Code Desktop | DSH |
|---|---|---|
| 规划 | 完整计划加增量转换 | 有文档的 todo_write 工具替代清单 |
| 编排 | JavaScript、并行 agent、schema 和重放 | 已安装的 workflow 包在上游支持脚本化协调。实际暴露情况和重放对等性尚未核实 |
| 上下文 | 延迟工具、项目记忆、压缩和隔离调查 | 会话日志、提示组装、插件和压缩 |
| 验证 | 集成的浏览器、shell 和可配置 hooks | shell 和 computer-use 能力。本地完成检查尚未核实 |

已安装的 DSH 归档包含 dsh-agent-loop、dsh-tool-todo、dsh-workflow 和 dsh-tool-workflow。已发布的上游行为可能与此版本不同。[DSH core](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/core.md) · [工具目录](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-catalog.md) · [Workflow 引擎](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/README.md) · [Computer use](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/computer-use.md)

<a id="how-to-test-the-difference"></a>
## 如何测试差异

从同一个 bug、干净的 checkout 和验收测试开始。在两个客户端都支持的情况下固定模型和端点。记录得到第一个有用发现的时间、冗余调用、人工干预、上下文增长和得到已验证修复的时间。用全新会话重复。如果模型变了，比较的就是整套配置。

对于 DSH，先检查当前预设暴露了哪些工具。然后一次测试一项改动，先从可执行的完成检查开始，再到选择性上下文检索和独立审查。Anthropic 在一个研究 harness 中研究了独立的规划者、生成者和评估者角色。本地证据并不表明普通 Desktop 轮次总是使用这些角色。[长时间运行的 agent](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) · [评估者研究](https://www.anthropic.com/research/harness-design-long-running-apps) · [Agent 评估](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)

<a id="local-evidence-locations"></a>
### 本地证据位置

- WindowsApps 下的 Claude Desktop 包，版本 19.9903.1.0，app/resources/app.asar。检查的以 j5PhFnt_、bu6NnN-3 和 DEXKeE-h 结尾的 chunk 分别涵盖启动选项、轮次指令和计划处理。
- Claude 启动日志位于 %LOCALAPPDATA%/Claude/logs/main.log，会话元数据位于 %USERPROFILE%/.claude/projects。
- DSH 包位于 %LOCALAPPDATA%/Programs/DeepSeek Harness/resources/app.asar。

本简报只包含汇总观察。原始 transcript 和应用包保留在各自的本地目录中。
