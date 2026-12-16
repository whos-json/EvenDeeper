# 浸泡测试

[English](README.md) | 中文

**无人值守的运行能不能扛过模型服务器掉线？**

[claude vs dsh 取证](../forensics/claude-vs-dsh.md)里有运行死在 basalt 掉线上：长项目里 62 次连接被拒后的重试，还有直接结束的轮次。旧的默认重试策略重试五次就放弃，每次间隔最多 10 秒，所以大约 15–30 秒的掉线就会弄死一个轮次。对偶尔抽风的请求来说这没问题。对“通宵运行跑着的时候我重启了模型服务器”来说就不行了。

所以这个文件夹是一个浸泡测试工具：一个稍长的 headless 任务，一个按计划切断模型连接的代理，以及一次对 headless 进程的硬杀再恢复。

## harness 里改了什么

- **重试策略里的掉线预算。** 每个提供方上的 `retryPolicy.outage`（normal 模式）：一旦掉线类失败（`TRANSPORT`、`TIMEOUT`、`SERVER`、`RATE_LIMIT`，涵盖连接被拒/重置、`fetch failed`、502/503/504/529 和 429）用完了 `maxRetries`，同一条重试链会继续下去。退避时间持续翻倍，最多到 `outage.maxDelayMs`（默认 3 分钟），直到距离这条链第一次重试已经过去 `outage.budgetMs`（默认 30 分钟）。`Retry-After` 原样等待，只要剩余预算够，即使超过上限也照等。客户端错误（400/401/403/404/413）从不属于任何一组。`outage.budgetMs: 0` 恢复旧的只按次数的行为。代码：[retry-policy.ts](../../packages/llm/llm/src/retry-policy.ts)、[llm-retry](../../packages/llm/llm-retry/src/index.ts)。
- **不会双重重试。** pi-ai 自己的重试已经关掉了（[pi-ai 适配器](../../packages/llm/llm-pi-ai/src/adapter.ts)里的 `maxRetries: 0`），所以 `dsh-llm-retry` 是唯一做重试的一层。
- **看得见的状态行。** 每次计划好的重试本来就是一个持久化的 `llm/retry` 事件，网页聊天也早就把它渲染成倒计时行。现在 headless `--json` 也会打印它：`{"type":"status","phase":"retrying","delayMs":29500,"code":"TRANSPORT","message":"model server unreachable, retrying in 30s",…}`。
- **崩溃/被杀后恢复。** 不需要新东西：`headless --session-id <id> "<prompt>"` 本来就会接管持久化的会话，agent loop 的恢复会关闭被中断的轮次（`turn/end` interrupted），给仍在运行的调用回复 `TOOL_OUTCOME_UNKNOWN`，已完成的工具结果不动。todo ledger、目标和压缩 manifest 都是会话日志上的投影，所以会跟着一起回来。浸泡测试会端到端检查这一点。

## 桌面端的会话自动恢复

我研究过在桌面 profile 里挂载 [session-auto-resume](../../packages/experimental/session-auto-resume/README.zh.md)，最后让它保持可选（插件 → 更多 → 实验性 → session auto-resume）。它做的事：标记每个有运行中轮次的会话，在下次 host 启动时恢复这些会话，并发送一条记录在日志里的“harness 重启了，继续”消息。崩溃循环（host 在 60 秒内挂掉）会退回到用卡片询问。

为什么不默认开启：

- 桌面端不会自己重启崩溃的 host；致命错误恢复对话框会问你。所以对无人值守的一夜来说，它只会在你下次打开应用时生效，而那时你本来也可以点继续。
- 默认 `policy: resume` 下，在轮次中途退出应用意味着工作会在下次启动时继续。如果你退出就是为了让它停下，这会让人意外。
- `DESKTOP_BUNDLES` 只给新 profile 预置，所以已有的安装反正也拿不到它。

如果你想要，把它打开；如果你更想每次重启都确认一下，就在你的 profile patch 里设置 `policy: ask`。

## 测试工具

- [fault-proxy.mjs](fault-proxy.mjs)：挡在模型服务器前面的回环代理。`refuse` 关闭监听器和所有打开的 socket，让客户端拿到 `ECONNREFUSED`；`503` 对每个请求都回 503；`drop` 在约 1.5 KB 后切断流式响应。独立模式有一个控制端口（`POST :<port+1>/fault {"mode":"refuse","seconds":30}`）。
- [soak.mjs](soak.mjs)：把 [fixture/](fixture/)（十个模块、十个测试文件、18 个测试，`node --test`）复制到一个全新的 git 仓库，带着 basalt + evendeeper patch 通过代理运行 `headless --json`，执行计划（默认 `refuse:30@3,503:180@8,drop:20@13,killshell@14`：每个故障在运行做了相应次数的工具调用且上一个窗口已关闭后触发；`killshell` 会等一个 shell 调用，好让杀进程落在命令执行中途），然后用 `--session-id` 恢复。它用 `Get-Process` 每 5 秒采样一次 headless node 进程的工作集和 cpu。
- 记录内容：fixture 测试通过且测试文件未被改动、按错误码统计的重试、有多个结果的 callId、恢复后被重复执行的已完成调用（以及其中哪些有副作用）、被中断的结果、杀进程前后丢失或倒退的 todo 项、墙钟时间、峰值 rss、cpu 秒数。

```sh
node research/soak/soak.mjs                       # local basalt on :8080, proxy on :8193
node research/soak/soak.mjs --plan "refuse:600@3" --deadline-min 40   # a 10-minute outage
```

## 结果

2026-12-16，本地 basalt（`qwen4-abliterated-nvfp4`，4 个槽位与其他 agent 共享，一次只跑一个），windows 11，除非注明都用默认重试策略。原始数字在 `results-2026-12-16-*.json` 文件里。

| 运行 | 实际触发的故障 | 重试 | 任务（18/18 测试，测试未改动） | 耗时 | 峰值 rss |
| --- | --- | --- | --- | --- | --- |
| 基线，`outage.budgetMs: 0`（旧策略） | 拒绝 60 秒 | 5 次 transport，然后轮次以 `ECONNREFUSED` 结束 | 22 秒时**失败** | 22s | 320 MB |
| 运行 1 | 拒绝 30 秒 → 3 分钟 503（紧接着） → 20 秒内流被切断 → 在工具调用之间杀进程 → 恢复 | 12 次 transport，3 次 server，最长等待 129 秒 | 通过 | 335s | 337 MB |
| 运行 2 | 拒绝 30 秒，3 分钟 503 | 6 次 transport，9 次 server，最长 136 秒 | 通过 | 349s | 329 MB |
| 运行 3 | 拒绝 30 秒，3 分钟 503，20 秒内流被切断（切了 6 条流） | 12 次 transport，9 次 server，最长 118 秒 | 通过 | 363s | 338 MB |
| 运行 4 | **在 `pwsh` 运行时**杀进程 → 恢复 → 拒绝 30 秒，3 分钟 503，drop 窗口（没有流量落进去） | 6 次 transport，9 次 server，最长 140 秒 | 通过 | 343s | 318 MB |

杀进程前后的恢复情况：

- 运行 4（命令中途被杀）：杀进程时有 25 个事件已持久化。恢复后的轮次为正在运行的 `pwsh` 调用拿到 1 个被中断的工具结果，0 个有两个结果的 callId，0 个被重复执行的已完成调用。那时还没有 todo 列表，所以这次运行说明不了 ledger 的情况。
- 运行 1（在调用之间被杀）：soak.mjs 在这里有个 bug（见下），所以我事后手动解码了日志：模块 1–5 的五个 `write` 调用在杀进程前已完成，没有一个被重跑；恢复后的轮次写了模块 6–10，跑了测试，并关闭了同一个 4 项 todo 列表。被中断的轮次以 `turn/end` interrupted 结束。
- cpu：每个 headless 进程在约 6 分钟内用了 7–12 cpu 秒。内存稳定在约 320–340 MB 工作集，重试过程中没有增长。

## 出了什么问题，老实说

- **运行太短。** 我的目标是 30–60 分钟。模型把十个模块批成一次或十次 `apply_patch` 调用，整个 fixture 约 6 分钟就做完，其中大部分是 3.5 分钟的注入掉线。所以这说明掉线和杀进程路径能用，不说明 6 小时的运行是稳定的。下一步是更大的 fixture。
- **按工具调用触发会饿死。** 计划按工具调用次数触发，运行 2 和 3 在杀进程（以及运行 2 里的 drop）轮到之前就结束了。运行 4 把杀进程挪到了最前面。
- **运行 1 里 soak.mjs 的 bug。** 会话日志是每个追加批次一个 zstd 帧，而 node 的 `zstdDecompressSync` 只解码第一帧，所以杀进程前的快照读出来只有 1 个事件，运行 1 里自动统计的恢复数字是在跟空气比。运行 2 之前已修复（按帧魔数切分）；运行 1 保留了一条说明此事的 `note`。
- **长时间掉线后接上得慢。** 一旦延迟涨到 2 分钟以上，服务器恢复后运行最多会空等那么久（运行 4：约 95 秒）。这是 3 分钟上限的代价；如果你宁愿更频繁地敲一台挂掉的服务器，就调低 `outage.maxDelayMs`。
- **网页重试行显示 “retry 7 of 5”**，出现在掉线阶段，因为事件里带的还是 normal 模式的 `maxRetries`。只是外观问题；我没动客户端。
- **没覆盖到：** 408/409 的处理依赖 pi-ai 的错误文本（408 从 “Request Timeout” 读成 `TIMEOUT`；409 不重试），桌面应用没做浸泡测试，也没有任何运行超过 30 分钟的预算。
