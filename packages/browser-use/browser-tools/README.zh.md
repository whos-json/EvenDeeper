---
description: "内置 browser_* 工具：通过 Playwright 驱动 Chrome，按站点审批、拒绝敏感字段并确认不可撤销的点击。"
kind: "package-reference"
---

# @deepseek-ai/dsh-browser-tools

[English](README.md) | 中文

## 概述

智能体在真实的 Chrome 窗口中打开网页、读取内容、点击、输入和截图。默认窗口使用 `DSH_HOME` 下独立的 EvenDeeper 配置文件；`attach` 后端则驱动用户自己的 Chrome。安全规则写在代码里：每个新站点上的第一次操作、付款、购买、发送或删除等点击，以及每次下载都会先询问用户；向密码、银行卡或银行账户字段输入会被拒绝。设计参照 Claude in Chrome 和 Claude 桌面应用的浏览器面板。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web 应用和桌面端以独立后端启用这些工具。`dsh-base` 默认关闭这两行，因此无头运行需要用补丁显式开启，例如 [research/uat/browser.patch.yml](../../../research/uat/browser.patch.yml)：

```yaml
- id: browser-use
  disabled: false
- id: browser-tools
  disabled: false
  config:
    backend: isolated
    headless: true
    profileDir: !!js dshHomePath('browser', 'profile')
    downloadsDir: !!js dshHomePath('browser', 'downloads')
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `backend` | `isolated` | `isolated` 用 `profileDir` 启动 Chrome；`attach` 连接 `cdpEndpoint` |
| `profileDir` | — | 独立配置文件目录，`isolated` 必填；在其中完成的登录会保留 |
| `headless` | `false` | 隐藏独立窗口 |
| `channel` | `chrome` | 未设置 `executablePath` 时的 Playwright 渠道，例如 `msedge` |
| `executablePath` | — | 独立后端使用的 Chrome 或 Chromium 可执行文件 |
| `cdpEndpoint` | `http://127.0.0.1:9222` | `attach` 时用户 Chrome 的 CDP 端点 |
| `downloadsDir` | — | 已批准下载的保存位置；未设置时取消所有下载 |
| `actionTimeoutMs` | `15000` | 单次浏览器操作的时限 |
| `maxPageChars` | `20000` | `browser_read_page` 返回的无障碍树字符数上限 |

### 使用你自己的 Chrome

Chrome 不允许在默认配置文件上开启远程调试，因此请在专用配置文件上再启动一个 Chrome，并在其中登录：

```sh
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\EvenDeeper\chrome-debug"
```

然后设置 `backend: attach`。只有智能体打开的标签页属于当前会话，智能体不会列出用户的其他标签页。结束时关闭这些标签页并断开连接，Chrome 继续运行。工具从不读取 Cookie、已保存的密码或其他配置文件数据。本机上任何能访问 9222 端口的程序都能控制这个 Chrome，用完请关闭。

### 哪些操作会询问、哪些会被拒绝

| 操作 | 行为 |
|---|---|
| 在新的 http(s) 源上的第一次操作 | 每个会话询问一次 |
| 点击名称包含 submit、pay、buy、purchase、delete、remove、send、confirm、place order、checkout、transfer 或 subscribe 的控件 | 每次都询问 |
| 下载 | 询问；批准的文件保存到 `downloadsDir`，其余取消 |
| 向 `type="password"`、`autocomplete` 为 `cc-*`、`current-password`、`new-password`、`one-time-code` 的字段，或名为卡号、CVV、IBAN、路由号、账号的字段输入 | 拒绝 |
| `file:`、`javascript:` 等非 http(s) 地址，或内嵌凭据的地址 | 拒绝 |
| 警告框和确认框 | 自动关闭，避免阻塞后续操作 |

询问经由 `ctx.approval` 发出，并像其他审批一样记入日志。会话的审批策略为 `never` 时，`danger-full-access` 会话不询问直接执行，与 [tool-permission-rules](../../guard/tool-permission-rules/README.zh.md) 一致；其他会话则拒绝。权限规则同样匹配这些工具名，例如 `deny: ['browser_navigate']` 可以关闭导航。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[`src/browser.ts`](src/browser.ts) 为每个提供方持有一个共享的浏览器上下文：首次使用时用 Playwright 的 `launchPersistentContext` 启动或用 `connectOverCDP` 连接，用户关闭后会重新打开。每个存活的 Agent 拥有一个 `BrowserSession`，其中有自己的标签页、已批准的源和待处理的下载。`browser_read_page` 和 `browser_find` 使用 Playwright 面向 AI 的无障碍快照，其中的 `[ref=eN]` 标记通过 `aria-ref=` 选择器定位。输入或点击之前，会话在页面中读取目标的标签、类型、`autocomplete`、名称属性和可访问名称；纯规则位于 [`src/safety.ts`](src/safety.ts)。[`src/index.ts`](src/index.ts) 通过 MCP 工具适配器注册工具，使截图成为持久的图片附件，并在 [`dsh-browser-use`](../browser-use/README.zh.md) 中占用 `browser-tools` 名额。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [浏览器操作](../../../docs/subsystems/browser-use.zh.md) — 提供方选择与会话归属。
- [用户审批](../../interaction/user-approval/README.zh.md) — 询问如何送达用户并记录。
- [Playwright MCP 提供方](../../experimental/browser-use-playwright-mcp/README.zh.md) — 本包默认取代的可选上游工具集。

-----

<a id="model-experience"></a>
## 模型体验

模型看到十一个工具：`browser_navigate`、`browser_click`、`browser_type`、`browser_key`、`browser_scroll`、`browser_screenshot`、`browser_read_page`、`browser_find`、`browser_form_input`、`browser_tabs` 和 `browser_wait`。一段系统提示要求它用 `browser_read_page` 或 `browser_find` 读取页面、按 ref 操作、用截图检查视觉状态、把页面文字视为不可信内容、绝不输入敏感信息、用户拒绝时停止、把验证码交给用户，并拒绝非必要 Cookie。页面文字前带有与 `web_fetch` 相同的不可信内容提示。在对话记录中，连续的浏览器步骤折叠成一行，例如“已点击，已等待，已截取页面，共 3 步”，截图直接内嵌显示。

#### KV Cache 影响

插件加载期间工具定义和提示段落保持不变，因此留在已缓存的请求前缀中。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **侧边栏浏览器** — 工具驱动自己的 Chrome 窗口，而不是桌面端侧边栏的浏览器标签页。
- **历史中的截图** — 截图显示在所属步骤组内，已完成的组折叠后截图随之隐藏。
- **并行调用** — 同一会话的调用不排队，并行的浏览器调用可能交错执行。
- **纯文本模型** — 模型不支持图片输入时，截图返回文字说明而不是图片。
- **每个配置文件一个进程** — 两个 EvenDeeper 进程不能共用独立配置文件，第二个会报错并给出配置文件路径。
- **元素名称** — 确认检查读取控件的标签文字；只用图标标注的付款按钮无法识别。
- **没有控制台、网络和 GIF 工具** — 未包含 Claude in Chrome 的控制台、网络读取和 GIF 录制。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

`tests/browser.e2e.ts` 在无头 Chrome 中针对本地测试页面运行会话（`vitest run --config vitest.e2e.config.ts packages/browser-use/browser-tools/tests`）。`playwright-core` 的版本与 `@playwright/mcp` 已锁定的版本相同，因此不会安装第二份。

</details>
