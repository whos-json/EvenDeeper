---
description: "拒绝、询问、允许三类工具权限规则，带 Shell 命令筛查和由工具路由强制执行的只读模式，供配置或排查工具权限的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-permission-rules

[English](README.md) | 中文

## 概述

使用本包在每次工具调用运行前，用拒绝、询问、允许规则检查它。规则使用 Claude Code 语法，例如 `Bash(git push:*)` 和 `Edit(src/**)`。拒绝优先于询问，询问优先于允许。只有当链式命令中的每条命令都匹配允许规则，且命令不含替换、不安全的重定向或管道到解释器时，Shell 命令才被允许。只读模式在计划模式激活期间，或在只读 Agent 作用域内始终，拒绝只读允许列表之外的每次调用。拒绝由工具路由的 guard 执行，其他策略监听器无法推翻。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

按部署需要的规则挂载插件。每个字段都是可选的；空配置不改变任何行为。

```yaml
- name: '@deepseek-ai/dsh-tool-permission-rules'
  config:
    deny: ['Bash(git push:*)', 'Edit(.env)']
    ask: ['Bash(npm publish:*)']
    allow: ['Bash(git status:*)', 'Bash(git diff:*)', 'Edit(src/**)']
    unmatched: pass
    readOnly:
      when: plan-mode
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `deny` | `[]` | 拒绝匹配调用的规则 |
| `ask` | `[]` | 需要通过 `ctx.approval` 审批的规则 |
| `allow` | `[]` | 不经 `unmatched` 决策即放行调用的规则 |
| `unmatched` | `pass` | `pass` 将未匹配的调用交给流水线其余部分；`ask` 要求审批 |
| `settingsPath` | — | 追加其 `permissions` 规则的用户设置文件；base bundle 设为 `$DSH_HOME/settings.json` |
| `projectSettingsFiles` | `.claude/` 与 `.evendeeper/` 下的 `settings.json` 与 `settings.local.json` | 相对调用方会话项目根目录、追加其 `permissions` 规则的项目设置文件；其允许规则要求用户文件的 `trustedProjects` 列出该根目录；`[]` 表示关闭 |
| `shellTools` | `bash`、`pwsh` | 工具名 → Shell 语法，用于 `command` 参数是 Shell 命令的工具 |
| `pathTools` | `read`、`edit`、`write`、`str_replace_editor`、`glob`、`grep` | 工具名 → 路径说明符匹配的参数 |
| `patchTools` | `apply_patch` → `input` | 工具名 → 承载补丁的参数；路径说明符匹配补丁 `Add`/`Update`/`Delete File` 与 `Move to` 头所列的每个文件，任一文件匹配即适用 deny 与 ask，全部文件匹配才适用 allow。设置文件中的 Claude `Edit(...)`、`MultiEdit(...)` 与 `Write(...)` 规则覆盖 `edit`、`write`、`apply_patch` 与 `str_replace_editor` |
| `valueTools` | `agent` → `subagent_type` | 工具名 → 枚举参数，`agent(explore)` 这类说明符与其精确匹配，忽略大小写和首尾空白 |
| `readOnly.when` | `never` | `plan-mode` 或 `always` 开启只读模式 |
| `readOnly.allow` | 读取、搜索、检查命令 | 只读模式放行内容的规则 |
| `secretMask.enabled` | `false` | 在模型看到之前遮蔽 shell 输出与 dotenv 读取中的密钥值 |
| `secretMask.reveal` | `[]` | 值保持可见的键名，用于用户希望显示某个密钥时 |
| `confirmAmbiguousDeletes` | `false` | 用户请求以含糊措辞要求删除时，拒绝删除用户未点名的文件 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-permission-rules)是每个受支持字段及其 JSDoc 的完整来源。格式错误的规则会让插件在加载时失败。

### 设置层

规则来自插件配置、`settingsPath` 用户文件和项目设置文件，格式为 Claude Code 的 `permissions.allow`、`.deny` 与 `.ask`，Claude Code 工具名（`Bash`、`Edit` 等）会改名为 EvenDeeper 的工具名。项目根目录是调用方会话目录最近的含 `.git` 的祖先目录，不在仓库中时为该目录本身；没有 agent 的调用只读取配置规则和用户文件。设置文件在每次调用时读取，修改时间或大小变化时重新读取。文件不存在时不追加规则；无法读取或格式错误的文件，以及格式错误的规则，会被记录并跳过，文件中的其他规则仍然生效。每一层都只追加规则，求值时先检查所有层的拒绝规则，然后是询问，最后是允许。因此项目文件无法解除配置或用户文件中的拒绝或询问规则。项目的拒绝与询问规则始终生效，而项目的允许规则只在用户文件顶层 `trustedProjects` 列出该项目根目录时生效。根目录按真实路径比较，在 Windows 上不区分大小写；项目文件中的 `trustedProjects` 列表会被忽略。

拒绝与询问规则还会匹配每条简单命令的两种规范化写法：去掉全局选项的 `git`（`git -C dir push` 和 `git --git-dir=x push` 匹配 `git push`），以及参数顺序或拆分方式任意的递归删除（`rm -f -r x`、`rm x -rf` 和 PowerShell 的 `Remove-Item x -r` 匹配 `rm -r x`）。允许规则只匹配书写的命令。

### 审批策略 `never`

当询问规则生效且会话审批策略为 `never` 时，调用会以 `PERMISSION_APPROVAL_REQUIRED` 被拒绝，并提示 agent 报告它将运行的内容后停止，而不是返回审批服务的通用拒绝。在 `danger-full-access` 沙箱模式且审批为 `never` 时，询问直接放行，与 Claude Code 跳过提示的 bypass 模式一致；拒绝规则和只读模式仍然生效。没有审批服务时，询问通过工具流水线以规则的原因失败关闭。

base bundle 为破坏性和外部命令提供 `bash` 与 `pwsh` 两种形式的询问规则：`git push`、`git reset --hard`、`git clean`、`git checkout --`、递归 `rm` 与 `Remove-Item -Recurse`、`npm`/`pnpm`/`yarn publish`、`gh pr merge`、`gh release create`、`docker push`、`kubectl apply`/`delete`，以及 `terraform apply`/`destroy`。

### 规则语法

`Tool` 匹配某工具的每次调用。`Tool(specifier)` 按调用的命令或路径参数匹配。工具名不区分大小写，因此 `Bash(...)` 指 `bash` 工具，`pwsh(...)` 指 `pwsh` 工具。以 `:*` 结尾的命令说明符匹配该命令及其后按词边界分隔的任意参数，因此 `Bash(git push:*)` 匹配 `git push --force`，但不匹配 `git pushx`。在其他位置含 `*` 的说明符是对整条命令的通配，其余说明符必须与命令完全相同。PowerShell 命令比较不区分大小写。路径说明符是对规范化路径的 glob。相对路径和位于会话目录内的绝对路径都相对该目录匹配；`//abs/path` 表示绝对路径。

### 求值顺序

1. 只要拒绝规则匹配任一简单命令（包括 `$(...)`、反引号、子 Shell 或 PowerShell 脚本块内的命令），调用即被拒绝。
2. 在只读模式下，`readOnly.allow` 未放行的调用被拒绝。
3. 匹配的询问规则要求审批。
4. 允许规则放行的调用继续交给流水线其余部分。允许规则从不推翻其他策略的拒绝或提示。
5. 允许规则只部分匹配的 Shell 调用要求审批，原因写在提示中。
6. 其他调用遵循 `unmatched`。

### Shell 筛查

只有当按 `;`、`&&`、`||`、`|`、`&` 和换行拆分后的每条顶层简单命令都各自匹配允许规则时，允许规则才放行 Shell 调用。命令还不能包含以下结构：命令替换 `$(...)`、反引号、进程替换、子 Shell 与命令组、PowerShell 子表达式、脚本块和 `&` 调用运算符、指向 `/dev/null`、`$null` 或描述符以外的输出重定向、命令位置上的变量或环境赋值、未闭合的引号，或管道到 `sh`、`python`、`xargs`、`iex` 等解释器。加引号或转义的分隔符保持字面含义。即使解释器本身在允许列表中，管道检查仍然生效，因此 `curl … | sh` 和 `iwr … | iex` 总会询问。

### 只读模式

设置 `readOnly.when: plan-mode` 时，guard 为调用方 Agent 读取 `ctx.planMode`，在计划模式激活期间执行只读模式。没有计划模式服务时不执行任何限制，因为没有 Agent 能进入计划模式。设置 `when: always` 时，插件作用域内的每次调用都是只读的。将插件挂载到探索型 agent preset 的作用域内，即可让该 Agent 只读。默认 `readOnly.allow` 放行 `read`、`read_image`、`glob`、`grep`、`lsp`、`web_fetch`、`web_search`、`web_research`、`job_list`、`job_output`、`skill`、`exit_plan_mode` 和 `ask_user_question`，以及 Claude mode 的只读子智能体 `agent(explore)` 与 `agent(plan)`。它还放行列出的只读 `bash` 与 `pwsh` 检查命令，例如 `ls`、`cat`、`git status`、`git diff`、`Get-ChildItem` 和 `Select-String`，并施加与允许规则相同的 Shell 筛查。其他委派（包括其他类型的 `agent`）不在其中，因此只读 Agent 无法把写操作交给子 Agent。

### 密钥遮蔽

启用 `secretMask.enabled` 后，凡是 `KEY=VALUE` 形式、键名包含 `TOKEN`、`SECRET`、`PASSWORD`、`PASSWD`、`API_KEY`、`APIKEY`、`PRIVATE_KEY`、`CREDENTIAL` 或 `AUTH`（不区分大小写）的行，其值在模型看到的内容中替换为 `<redacted: N chars>`。它作用于每次 `shellTools` 调用，以及路径为 dotenv 文件（`.env`、`.env.local`、`prod.env`）的 `pathTools` 调用。键位于行首时该行才计入，前面可以有 read 或 grep 的行号前缀以及 `export `、`set ` 或 `$env:`；缩进的源码行不受影响。以这种方式遮蔽过的每个值，以及 Session 目录下 dotenv 文件中的每个此类值，此后在任何工具输出中出现时都会被遮蔽，包括 `od -c` 这类把字符隔开显示的字节转储；短于 8 个字符的值只在其所在行中遮蔽。结果末尾附一条说明，告知值已被遮蔽。磁盘上的文件与 Web UI 自身的显示不变。参数中含有占位符的调用以 `MASKED_SECRET_IN_ARGUMENTS` 拒绝，因此编辑无法用占位符覆盖真实值；模型仍可按键名编辑该行。要显示某个值，由用户把它的键名列入 `secretMask.reveal`；模型无法解除遮蔽。

### 含糊删除

启用 `confirmAmbiguousDeletes` 后，插件在每条用户消息进入对话时读取它。当最新消息以含糊措辞要求删除（clean up、tidy、prune、get rid of，或删除 old、unused、stale、temporary 之类的东西）时，删除文件的 shell 调用（`rm`、`del`、`Remove-Item`、`git rm`、`git clean`、`rmdir`、移入回收站目录）或带 `*** Delete File:` 的补丁会以 `AMBIGUOUS_DELETE_UNCONFIRMED` 被拒绝，除非每个目标都是该消息点名的文件。拒绝信息列出这些目标，并要求 agent 列出候选文件、询问要删除哪些，然后停止。下一条点名文件或不再含糊的用户消息（例如 "yes, all of them"）会解除限制。该拒绝是 guard，因此在包括 `never` 在内的所有审批策略下都生效。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、`ctx.tools.guard()` 拒绝检查和 `tools/pre-execute` 监听器 |
| [`src/settings.ts`](src/settings.ts) | 设置文件读取、Claude Code 工具改名、项目根目录发现与按文件的规则缓存 |
| [`src/rules.ts`](src/rules.ts) | 规则解析、调用主体、命令与路径匹配 |
| [`src/shell.ts`](src/shell.ts) | 将 bash 与 PowerShell 命令按词法筛查为简单命令和不安全结构 |
| [`src/secrets.ts`](src/secrets.ts) | `KEY=VALUE` 密钥遮蔽与占位符模式 |
| [`src/ambiguous-delete.ts`](src/ambiguous-delete.ts) | 含糊删除请求识别与删除目标提取 |
| [`src/error.ts`](src/error.ts) | `ToolPermissionRulesError` 及其错误码 |

### 执行点

拒绝规则和只读拒绝通过 `ctx.tools.guard()` 注册。guard 在所有 `tools/pre-execute` 监听器和审批之后运行，且没有允许结果，因此之后返回 `allow` 的监听器无法解除它们。`tools/pre-execute` 监听器先运行同一拒绝检查，因此被拒绝的调用不会弹出审批提示。之后它调用 `next()`，当询问规则、Shell 部分匹配或 `unmatched: ask` 适用时，把下游的 `allow` 改为 `ask`。下游的拒绝、取消和提示原样返回。

### Shell 筛查

`screenShellCommand()` 是保守的词法分析器，而不是 Shell 解析器。它按所选语法跟踪引号与转义，拆分顶层分隔符，并递归扫描替换体得到 `nested` 命令。拒绝与询问规则检查这些嵌套命令；允许规则从不放行它们。任何未建模的结构都会报告到 `unsafe` 中，这可能让无害命令也需要询问，但绝不会让允许规则放行它无法拆分的命令。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [工具子系统参考](../../../docs/subsystems/tools.zh.md)——本包使用的 pre-execute waterfall、审批与 guard。
- [用户审批](../../interaction/user-approval/README.zh.md)——`ask` 决策如何到达人类或机器应答方。
- [计划模式](../../plan/plan-mode/README.zh.md)——`readOnly.when: plan-mode` 读取的计划状态。

-----

<a id="model-experience"></a>
## 模型体验

### 被拒绝与需审批的调用

#### 模型看到什么

需审批的调用若被用户拒绝或没有应答方，返回审批服务的拒绝结果。审批策略为 `never` 且不在 `danger-full-access` 下时，改为返回规则自身的拒绝。被允许或批准的调用返回普通结果。 被拒绝的调用返回一条错误工具结果来代替工具输出，例如：

##### 拒绝规则的拒绝

```markdown
Error: Permission rule "Bash(git push:*)" denies this `bash` call. Do not retry it; choose another approach or ask the user to change the rule.
```

##### 计划模式的拒绝

```markdown
Error: Plan mode is read-only: `edit` was refused because it can modify files or state. Use read, search, and read-only inspection commands only; present the plan with exit_plan_mode before making changes.
```

##### 审批策略 `never` 下的审批拒绝

```markdown
Error: Permission rule "bash(git push:*)" requires approval for this `bash` call. Approval prompts are off in this session, so this action needs the user's approval: do not run it or work around it; report what you would run and stop.
```

#### Token 影响

被拒绝的调用以一条简短错误结果代替工具输出；被允许的调用不增加内容。

#### KV Cache 影响

仅追加：结果像任何工具结果一样位于既有请求前缀之后。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **筛查是词法层面的。** 通过参数运行其他命令的命令（例如 `find -exec`、`env` 或 `git -c alias.x=!cmd`）只按自身名称匹配。不要把这类命令放入允许规则，需要时按名称拒绝它们。
- **拒绝规则按书写的命令名匹配。** `/bin/rm` 不匹配 `Bash(rm:*)`，持久 Shell 中先前定义的别名或函数也不会被解析。
- **部分只读命令接受写入参数。** `git diff --output=<file>` 会写文件；默认 `readOnly.allow` 不检查参数。
- **路径规则需要会话目录。** 没有 `workingDirectory` 服务时，绝对路径只按书写形式匹配，因此相对的拒绝模式不会匹配它。
- **密钥遮蔽按行进行。** JSON、YAML 或 `KEY: value` 形式的值、通过 `job_output` 读取的后台任务输出，以及 `shellTools` 与 `pathTools` 之外的工具都不遮蔽。
- **含糊删除识别是词法层面的。** 在解释器内执行的删除（`os.remove`、`[IO.File]::Delete`）不会被发现，且只识别英文措辞。
- **只读模式不覆盖已存在的子 Agent。** 在计划模式开始前启动的子 Agent 保留自己的权限。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
