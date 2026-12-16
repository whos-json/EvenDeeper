---
description: "跟随智能体：会话标题栏中的准星开关与右侧边栏窗格，显示智能体正在读取或写入的文件，并把流式编辑实时绘制为行内差异。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-follow-agent

[English](README.md) | 中文

## 概述

`dsh-client-ui-follow-agent` 让读者在智能体工作时跟随它。会话标题栏中的准星开关会打开一个右侧边栏窗格。窗格显示智能体正在读取或写入的文件；当模型仍在生成工具参数时，就把流式的 `write`、`edit` 或 `apply_patch` 绘制为行内差异，并在输入位置显示光标。智能体每触及一个新文件，窗格就随之切换；读者在代码中滚动、点击或按键时停止跟随。这一想法与交互来自 Zed 的“跟随智能体”（[设计笔记](../../../research/zed-follow/DESIGN.md)）。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发笔记](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

`@deepseek-ai/dsh-web-app` 套件默认加载此包。每个会话的跟随默认关闭，直到读者开启；开启后该选择对这个会话一直有效，直到页面重新加载。

- **开关。** 准星图标按钮是会话标题栏的第一个工具项（order `-15`，位于会话面板开关之前）。提示文字为“跟随智能体”或“停止跟随智能体”，并显示快捷键键帽。`aria-pressed` 报告状态；跟随时图标使用强调色，底色为强调色的浅色填充。
- **快捷键。** `agent.followToggle`：桌面端（macOS、Windows、Linux）以及 macOS 与 Windows 上的 Web 端为 Primary+Alt+L。Linux 上的 Web 端只接受少数固定组合，因此那里没有默认绑定，读者可在快捷键设置中自行绑定。该命令作用于屏幕上的会话；没有会话时会被阻止，并提示“打开一个会话后才能跟随智能体”。
- **窗格。** 开启跟随会在右侧边栏打开 `follow-agent` 标签页。标题行显示路径、调用状态（正在写入、正在应用、已应用、未应用、正在读取、已读取），以及“跟随中”或“继续跟随”按钮。跟随时窗格带 2px 强调色边框，并把光标或改动滚动到视图中央。
- **停止跟随。** 在代码中滚动滚轮、按下指针、触摸，或按下除 Tab 与单独修饰键以外的任意键，都会停止跟随。关闭标签页同样停止跟随。此后窗格保留它正在显示的调用，仍接收这一调用自身的更新，但不会切换到其他调用；“继续跟随”、开关或快捷键会跳到最新的调用。
- **绘制内容。** 上下文行带行号。被替换的行以删除差异色加删除线显示，不占行号。正在写入的行使用新增差异色，光标是一条强调色竖条。工具运行后，窗格重新读取文件，并以强调色左边线标记改动，其填充会淡出。`read` 以强调色浅色填充高亮返回的行范围。
- **上限。** 超过 `limits.maxBytes`（默认 2 MiB）或 `limits.maxLines`（默认 20,000 行）的文件不显示代码，而显示“文件过大，无法实时跟随”；内容超过字节上限的流式写入同样如此。非 UTF-8 文本或含 NUL 字节的文件显示“无法显示此文件”。

| 配置 | 默认值 | 含义 |
|---|---|---|
| `limits.maxBytes` | `2097152` | 实时绘制的最大文件，以及最大流式写入内容 |
| `limits.maxLines` | `20000` | 实时绘制的最多行数 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

**流式参数本来就会到达浏览器。** 提供方的 `tool-call-delta` 分块以 `agent/assistant-stream` 帧传输，在会话引擎中成为携带 `{ id, name?, argumentsDelta }` 的 `assistant/live-chunk` 事件，随后是带完整参数的 `block-end`，再之后是持久的 `tool/call` 与 `tool/result`。此包不需要任何 Host、契约或会话事件改动。

**目标。** 此包注册自己的 `follow-agent` 会话目标。它的 Definition 按调用 id 把每个根级文件工具调用（`read`、`edit`、`write`、`apply_patch`）折叠进一个 `PartialArguments` 视图：增量就地追加并递增修订号，`block-end` 与 `tool/call` 定稿文本，`tool/result` 记录 `done` 或 `failed` 以及结果元数据。所在步骤或轮次关闭时仍在流式或运行中的调用显示为失败。构建器保留智能体最近触及的调用；唯一例外是仍在流式输出的调用，不会被期间仅仅完成的另一个调用夺走窗格。实时分块每个动画帧发布一次。

**位置。** `followLocation` 从惰性参数中读出调用指向何处：路径只在其结束引号到达后才使用；`old_string`、`new_string` 或 `content` 取已解码的前缀（被截断的转义会被暂缓）；`read` 优先使用结果中的最后行号，其次才是 `offset` 与 `limit`。`patchLocation` 增量解析 Codex 补丁文本：不完整的最后一行从不被当作文件头或标记；最新的 `*** Add File` 成为流式写入，最新 `*** Update File` 的最新块成为实时替换，其前面的完整块先在内存中应用。

**视图模型。** `buildFollowView` 把调用与已加载的文件变成四段整行文本（之前、被删除、写入中、之后）和一个光标偏移。实时替换在块的定位文本之后查找要替换的文本，扩展到整行，并把两侧共有的上下文行移出改动：开头的立即移出，结尾的在文本完整后移出。已完成的替换按其新文本在重新读取的文件中再次定位。匹配在 LF 文本上进行。

**控制器。** 每个会话绑定对应一个 `FollowController`，持有跟随标志、正在显示的调用与已加载的文件，并发布视图。每个路径加载一次文件，调用完成后再加载一次，使视图显示工具运行后磁盘上的内容；重新加载期间保留上一视图，不闪现加载行。读取通过 `remote.workspaceFiles` 进行（先 `stat` 再 `readBytes`，使字节上限在传输字节之前生效），路径相对会话目录解析。

**窗格。** 纯 DOM，不使用编辑器：行按 200 行一块记忆化渲染，增长中的写入只重绘最后一块；行号来自 CSS 计数器；滚动到锚点是在 effect 中写入 `scrollTop`。不导入其他客户端插件的值。

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 词典、目标、控制器、标签页类型、标题栏开关、窗格、快捷键 |
| [`src/client/definition.ts`](src/client/definition.ts) | `follow-agent` 目标：Definition、调用选择、构建器 |
| [`src/client/locations.ts`](src/client/locations.ts) | 调用指向何处；增量 `apply_patch` 解析 |
| [`src/client/view-model.ts`](src/client/view-model.ts) | 窗格的分段、光标与锚点 |
| [`src/client/controller.ts`](src/client/controller.ts) | 每个会话的跟随状态、文件加载、视图发布 |
| [`src/client/read-file.ts`](src/client/read-file.ts) | 带上限的 UTF-8 文件读取 |
| [`src/client/FollowPane.tsx`](src/client/FollowPane.tsx) | 窗格及其标签页标题 |
| [`src/client/FollowToggle.tsx`](src/client/FollowToggle.tsx) | 标题栏开关 |
| [`src/index.ts`](src/index.ts) | Host 配置：实时视图上限 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Zed 跟随设计](../../../research/zed-follow/DESIGN.md) — Zed 的做法、差距分析以及已实现的内容。
- [ui-conversation](../ui-conversation/README.zh.md) — 会话引擎、目标以及会话标题栏插槽。
- [ui-sidebar-right](../ui-sidebar-right/README.zh.md) — 窗格所在的标签页系统。
- [客户端包地图](../README.zh.md) — 相邻的浏览器 UI 包。

-----

<a id="model-experience"></a>
## 模型体验

无。此包只读取会话流与工作区文件，不添加工具、提示词分段或会话事件。

#### KV Cache 影响

无。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- **是预览，不是文件本身。** EvenDeeper 只在工具运行时写入文件，因此流式差异绘制在最近一次加载的文件之上。期间被其他进程修改的文件，在调用完成前仍显示旧文本。
- **只取第一个匹配。** 实时编辑放在其旧文本的第一个匹配处（补丁则在块的定位文本之后）；`replace_all` 只显示第一处。
- **Host 不提供行号。** 文件工具的差异元数据不含行号，因此已完成的改动按其新文本再次定位；找不到该文本时退回显示整个文件。
- **没有语法高亮。** 窗格是纯文本。
- **没有保持时间。** 另一个调用一有变化窗格就切换；只有流式中的调用会抵挡已完成的调用。
- **没有外部编辑器。** 在 VS Code 或 Zed 中跟随延后实现。
- **发送并跟随。** 不提供 Zed 的 Ctrl+Enter 发送并跟随：Primary+Enter 已绑定为输入框的互补投递方式。按会话保持的开关覆盖了这一场景。
- **准星图标。** 基础图标集中没有准星，此包按图标的 1px 描边自绘 16px 图标，尚待设计评审。

<a id="dev-note"></a>
### 开发笔记

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
