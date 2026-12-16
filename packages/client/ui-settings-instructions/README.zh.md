---
description: "指令设置页：通过 instructionFiles Host Remote 编辑用户 AGENTS.md 以及当前项目的 EVENDEEPER.md 与 EVENDEEPER.local.md。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-instructions

[English](README.md) | 中文

## 概述

打开**设置**并选择**指令**，即可在客户端内编辑智能体在每个会话开始时读取的指令文件。页面只编辑三个文件：**用户指令**（`$DSH_HOME/AGENTS.md`，适用于所有项目）、**项目指令**（项目根目录的 `EVENDEEPER.md`，共享并提交）和**个人项目记忆**（项目根目录的 `EVENDEEPER.local.md`，仅个人使用）。每个文件单独保存；如果文件在页面加载后已在磁盘上被修改，保存会被拒绝并提供**重新加载**操作。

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

设置中的**指令**入口打开本页。每个文件显示标签、Host 上的绝对路径、作用范围提示和等宽编辑器；尚不存在的文件显示为空，点击**保存**时创建。输入后文件标记为**有未保存的更改**并启用其**保存**；离开设置会丢弃未保存的草稿。项目文件属于主视图中显示的会话：项目根目录是该会话工作区最近的包含 `.git` 的祖先目录，否则为工作区本身。没有这样的会话时，页面只显示用户文件。

文件在页面读取后于磁盘上被修改时，**保存**不写入并给出说明；**重新加载**重新读取所有文件并替换草稿。其他原因导致的保存失败会保留草稿并说明文件未保存。

Host 半侧由 web-app bundle 加载，需要一项设置：

| 字段 | 含义 |
|---|---|
| `userFile` | 用户文件的绝对路径；bundle 设为 `!!js dshHomePath('AGENTS.md')`。 |
| `maxBytes` | 单个文件读写的 UTF-8 字节上限（含）；默认 256 KiB。 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Host 半侧是 `InstructionFiles`，一个位于 `instructionFiles` 命名空间的 `TypertRemoteService`，有两个方法。`read(sessionId)` 返回用户文件；当 `ctx.workspaceFiles.scopeOf` 能解析该会话的工作区根目录时，还返回项目文件和个人文件。`write(sessionId, kind, text, expectedVersion)` 只根据 `kind` 推导路径，客户端从不传路径；它拒绝未知的 kind（`gateway/bad-request`）、超出上限的文本（`instruction-file/too-large`）以及没有可解析会话的项目文件（`instruction-file/no-project`）。版本是文件字节的 SHA-256，文件不存在时为空；`expectedVersion` 与当前版本不同的写入返回 `{ ok: false, reason: 'conflict', file }` 并带上当前内容。写入经由 `writeFileAtomic`，它会创建父目录并以重命名替换文件。不是 UTF-8 的文件读取时报 `instruction-file/not-text`。

浏览器半侧在 `settings.section` slot 注册 `instructions` 条目。`InstructionsController` 维护页面快照（每个文件一份草稿）并调用 Remote；每次加载时读取 `mainView` 引用计数为正的会话。`InstructionsSection` 挂载时读取，并在 `ui-primitives` 的 `SettingsForm` 中渲染每个文件，文案来自本包的 `settings.instructions` 字典。`instructionFiles` Remote 由 `api-remotes` 汇编挂载；LiveShare 把两个端点都归为仅所有者可用。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [agent-instructions](../../context/agent-instructions/README.zh.md)——把这些文件读入会话上下文的加载器。
- [ui-settings](../ui-settings/README.zh.md)——本页注册进去的 `settings.section` slot。
- [ui-primitives](../ui-primitives/README.zh.md)——本页渲染的设置表单。
- [workspace-files](../../api/workspace-files/README.zh.md)——Host 半侧复用的会话工作区解析。

-----

<a id="model-experience"></a>
## 模型体验

无，本包只编辑磁盘上的文件，不注册任何模型面；进入模型的内容由 agent-instructions 加载器负责。

#### KV 缓存影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **检查与替换是两步**——版本检查和替换用的重命名不是原子操作，其他程序在两者之间的写入会被覆盖。
- **只针对主视图会话**——页面编辑打开时主视图中会话的项目文件；要编辑另一个项目，需先打开该项目的会话。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
