# uat 运行器

[English](README.md) | 中文

`run.mjs` 把每个用例放进 `C:/ed-uat` 下一个全新的 git 工作区里运行，记录事件、最终文本和 token 用量，然后运行该用例隐藏的 verify。所有条件都连同一个本地 basalt 模型（`qwen4-abliterated-nvfp4`，196,608 token 窗口），所以唯一变化的是 harness。

```
BASALT_API_KEY=local node research/uat/run.mjs --condition <name> --only bugfix,search --reps 1 --jobs 1 --out <file>
```

## 条件

| 条件 | 运行什么 | 怎么驱动 |
| --- | --- | --- |
| `base`、`evendeeper`、`claude-mode*`、`papers` 等 | 带 `run.mjs` 里叠加配置的 evendeeper headless | `dsh headless --json` |
| `--repo <checkout>` | 原版 deepseek harness | 同上，从那个 checkout 运行 |
| `claude-code` | claude code cli | `claude -p --output-format stream-json --dangerously-skip-permissions`，`ANTHROPIC_BASE_URL` 指向 basalt |
| `opencode` | opencode cli | `opencode run --format json --auto --title uat "<prompt>"`，在 `opencode.json`（`OPENCODE_CONFIG`）里配置自定义 `@ai-sdk/openai-compatible` provider，`permission: allow` |
| `hermes` | hermes agent cli | `hermes -z "<prompt>" --yolo --usage-file <home>/usage.json`，在 `$HERMES_HOME/config.yaml` 里设 `model.provider: custom` |
| `codex` | codex cli | `node codex.js exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -C <cwd> "<prompt>"`，在 `$CODEX_HOME/config.toml` 里加 `[model_providers.basalt]` |

| `aider` | aider 0.86.2 | `aider --model openai/<model> --openai-api-base <basalt> --yes-always --no-auto-commits --no-gitignore --message "<prompt>"`，外加 home 里的一个模型设置文件（`diff` 编辑、开 repo map）和一个模型元数据文件（196,608 窗口） |

aider 固定的 numpy 版本需要 python 3.12 或更早，所以它装在自己的 venv `C:/ed-competitors/aider/venv` 里，用 winget 装的 python 3.12 建的（`UAT_AIDER_EXE` 可以改路径）。

## 隔离

每次 opencode、hermes、codex 或 aider 运行都会得到一个清空的 home：`C:/ed-uat/<condition>-home-<worker>`。`HOME`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、四个 `XDG_*` 目录、`GIT_CONFIG_GLOBAL` 以及工具自己的 home（`OPENCODE_CONFIG`、`HERMES_HOME`、`CODEX_HOME`）都指向它里面，所以用户真实的配置、会话、记忆和登录既不会被读也不会被写。provider 密钥（`*_API_KEY`、`*_TOKEN`、`*_SECRET`、`OPENAI_*` 等）和 `CLAUDE*`/`ANTHROPIC*` 变量都会去掉，只留下 `BASALT_API_KEY=local`。stdin 是关闭的，不然 opencode 和 codex 会等着从里面读提示。`PWD` 也设成工作区：opencode 从 `PWD` 取项目文件夹，而继承来的 `PWD` 指向这个仓库，所以第一次冒烟测试跑到了错误的地方去找文件。

什么都不应该离开这台电脑：

- opencode 带 `OPENCODE_DISABLE_MODELS_FETCH`、`_AUTOUPDATE`、`_LSP_DOWNLOAD`、`_DEFAULT_PLUGINS`、`_CLAUDE_CODE` 和 `_EXTERNAL_SKILLS` 运行。它仍会往每个新配置目录里 npm 安装 `@opencode-ai/plugin`，所以 `npm_config_registry` 指向一个不通的本机端口，让这次安装静默失败。反正也没用任何插件。
- 在全新的 home 里，opencode 会从 github 下载 ripgrep，除非 `PATH` 上已有 `rg.exe`。每次竞品运行都把 `C:/ed-uat/bin` 放在 `PATH` 最前面，所以往那里放一个 `rg.exe`。
- hermes 设了 `updates.check: false`、`auth.adopt_external_logins: false`、`lsp.enabled: false`、`security.allow_lazy_installs: false` 和 `HERMES_DISABLE_LAZY_INSTALLS=1`。没有这些，它第一次运行会拉取插件目录、安装四个默认插件，并 npm 安装一个 lsp 服务器。`-z` 还会留下一个 gateway 进程，运行器每次运行后按 `gateway.pid` 把它结束掉。
- codex 设了 `check_for_update_on_startup = false`，并关掉 analytics 和 feedback。
- aider 带 `--no-check-update`、`--analytics-disable` 和 `LITELLM_LOCAL_MODEL_COST_MAP=True`（不然 litellm 会从 github 拉成本表）。`HTTP(S)_PROXY` 指向一个不通的本机端口，`NO_PROXY=127.0.0.1,localhost`，所以它别的请求都会失败。冒烟测试期间对 aider 进程做的 tcp 轮询只看到本机回环连接：`127.0.0.1:8080` 上的 basalt，以及 python 自己的本地 socket 对。它的聊天、输入和 llm 历史都写进 home。repo map 的标签缓存（`.aider.tags.cache.v4`）仍然落在工作区里，所以运行器把 `.aider*` 加进 `.git/info/exclude`，让它不出现在 verifier 读的 git status 里。

想确认请求去了哪里，把 `UAT_OPENAI_BASE_URL` 设成一个 [capture-proxy.mjs](capture-proxy.mjs) 端口。它会记录每个请求体，但不记录凭据。

## 公平性

- 同一个模型、同一个窗口、同样的单用例超时（`--timeout`，或用例自己的 `timeoutMs`），冒烟测试用 `--jobs 1`。
- 思考保持各 harness 的默认值。opencode 和 codex 不发 effort，所以 basalt 用模型默认值。hermes 发 `reasoning_effort: medium`，这是它自己的默认值。evendeeper 用它自己的设置。
- 输出上限：opencode 设为 32,000，和 evendeeper 的默认值一样。hermes 和 codex 对自定义 provider 不提供这个设置。
- 每个 harness 读自己的指令文件。用例文件里的 `EVENDEEPER` 对 opencode、hermes、codex、aider 和上游 dsh 换成 `AGENTS`，对 claude code 换成 `CLAUDE`。
- hermes 写 `AGENTS.md` 前会问人，即使开了 `--yolo` 也一样。没人能回答，所以关掉了 `protected_instruction_files`。claude code 在跳过权限时可以写 `CLAUDE.md`。
- hermes 不带写入后的 lsp 诊断运行，因为打开它需要下载。opencode 的 lsp 默认也是关的。
- 每次运行都从空 home 开始，所以没有哪个 harness 会把记忆或技能从一个用例带到下一个用例。
- codex 对自定义 provider 只用 responses api（`wire_api = "chat"` 已被移除），所以走 basalt 的 `/v1/responses`。它还会警告没有这个模型的元数据，退回通用默认值。
- aider 是个例外：它是结对编程工具，不是调用工具的 agent。它看 repo map（文件名加上打了标签的函数和类），开口要文件，`--yes-always` 就把文件加进来。它没有搜索工具。它会建议 shell 命令，但就算开了 `--yes-always`，运行命令那一问也会答"否"，所以它从不跑测试也不 grep。需要跑命令或搜内容的用例它都够不着。git 保持开着，因为 repo map 需要它，verifier 也读 git status，但它从不提交。它没有自己的指令文件，所以用例里的 `AGENTS.md` 用 `--read` 加载，这是它文档给的做法。未知模型默认整文件编辑、不开 repo map，所以设置文件给它 `diff` 编辑和 repo map，和 aider 认识的模型一样。
- 系统提示和工具大小差别很大。按第一个请求测得：opencode 约 9.7k 字符系统提示加 10 个工具（约 21k 字符），hermes 约 14.8k 加 19 个工具（约 33k），codex 约 18.8k 加 8 个工具（约 18k）。

## 记录什么

工具调用、最终文本和 token 会被改写成 `summarize()` 读取的 headless 事件格式。verifier 会检查的工具名会做映射，比如 shell 映射成 `bash`，todo 工具映射成 `todo_write`。

- opencode：`tool_use`、`text` 和 `step_finish` json 事件。
- codex：`item.completed` 和 `turn.completed`。缓存 token 从 `input_tokens` 里拆出来。
- aider：stdout 里的 `Applied edit to <file>` 记为 `edit`，`Added <file> to the chat` 记为 `read`，每行 `Tokens: … sent, … received` 算一步。最终文本是聊天历史文件里最后一个用户轮次之后模型的回复，去掉思考部分。
- hermes：`-z` 只打印最终文本。token 来自 usage 文件。工具调用来自对该会话的 `hermes sessions export`。

如果某个 harness 没给出能解析的内容，就用最终的 stdout 文本，token 记为 null。每个 harness 的版本以 `harnessVersion` 写进报告。
