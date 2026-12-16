---
description: "只读 reddit 工具：子版块列表、帖子与评论树、搜索与用户帖子，通过 OAuth 仅应用访问或 Reddit 公开 JSON。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-reddit

[English](README.md) | 中文

## 概述

`dsh-tool-reddit` 为模型提供一个只读 `reddit` 工具：列出子版块帖子（hot、new、top、rising）、读取帖子及其评论树、展开折叠的 "more" 评论、全局或在单个子版块内搜索帖子，以及列出某用户的公开帖子。它没有写操作。配置中指定名称的环境变量含有 Reddit OAuth 应用的 id 与 secret 时，它使用仅应用 OAuth；否则尝试 Reddit 的公开 `.json` 端点，并在 Reddit 拒绝时返回说明 OAuth 配置方法的错误。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发笔记](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

[base 组合](../../bundle/base/cordis.patch.yml)挂载此工具。要可靠访问，请在 https://www.reddit.com/prefs/apps 创建一个 "script" 应用，把其 id 与 secret 导出为 `REDDIT_CLIENT_ID` 与 `REDDIT_CLIENT_SECRET`，并把 `username` 设为拥有该应用的账号，使 `User-Agent` 按 Reddit API 规则写作 `<platform>:<appId>:<appVersion> (by /u/<username>)`。

```yaml
- id: tool-reddit
  name: '@deepseek-ai/dsh-tool-reddit'
  config:
    username: your_reddit_name
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `clientIdEnv` / `clientSecretEnv` | `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` | 存放 OAuth 应用凭据的环境变量 |
| `platform` / `appId` / `appVersion` | `desktop` / `evendeeper` / 包版本 | `User-Agent` 各段 |
| `username` | `''` | `User-Agent` 中写明的应用所有者；为空时省略 `(by /u/…)` |
| `publicBaseUrl` / `oauthBaseUrl` / `tokenUrl` | Reddit 的 origin | 端点，可为测试覆盖 |
| `timeoutMs` | `20000` | 单次请求超时 |
| `cacheTtlMs` | `60000` | 缓存响应的有效期；`0` 禁用缓存 |
| `bodyChars` | `500` | 每条评论或列表正文保留的字符数（帖子正文保留四倍） |
| `maxOutputChars` | `40000` | 单次工具结果的上限 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-reddit)列出所有字段。无效值在加载时以 `RedditError` 错误码 `REDDIT_INVALID_CONFIG` 失败。

### 失败与恢复

失败为 `RedditError`，错误码包括 `REDDIT_BLOCKED`（匿名请求遇到 403、429、重定向或非 JSON 响应；消息说明 OAuth 配置方法）、`REDDIT_RATE_LIMITED`、`REDDIT_AUTH_FAILED`、`REDDIT_AUTH_REQUIRED`（未配置 OAuth 时展开 "more" 评论）、`REDDIT_NOT_FOUND`、`REDDIT_TIMEOUT` 与 `REDDIT_NETWORK_ERROR`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置、参数校验、`reddit` 工具及其动作分派 |
| [`src/client.ts`](src/client.ts) | `RedditClient`（令牌、缓存、限速状态、请求）与紧凑文本格式化 |

客户端缓存仅应用令牌直到过期前一分钟，添加 `raw_json=1`，并保留 64 条响应缓存。它读取 `X-Ratelimit-Remaining` 与 `X-Ratelimit-Reset`，额度用尽后直到重置前拒绝后续请求，遇到 429 时按其 `Retry-After` 封禁。不跟随重定向。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Web 包地图](../README.zh.md)——此工具所在的 web 家族。
- [Reddit Data API wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)——API 条款与速率限制。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到的内容

生成的 [`reddit` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-reddit)。本包不添加系统提示词区段。

#### Token 影响

插件挂载期间每次请求有固定的 schema 成本。

#### KV Cache 影响

插件保持挂载时前缀稳定；加载或卸载可能从第一个变化的 schema token 起使复用失效。

### 结果

#### 模型看到的内容

紧凑文本。列表为每个帖子编号，给出标题、分数、评论数、作者、子版块、时间、id 与永久链接、截断的正文，存在下一页时给出 `More results: call again with after=<cursor>`。帖子先显示正文，再显示带 `[dN]` 深度标记的缩进评论树；折叠的回复显示为一行 "more replies"，配置 OAuth 时列出供 `action=more_comments` 使用的 id。失败变为 `Error: <message>`；参数错误变为 `Error: invalid arguments: <rule>`。

#### Token 影响

受 `bodyChars`、`limit`、`depth` 与 `comment_limit` 参数以及 `maxOutputChars` 约束；保留的结果在压缩前会被重发。

#### KV Cache 影响

只追加；新出现的内容位于可复用请求前缀之后，不会使已有 KV-cache 条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


- **匿名访问经常被拒绝**——Reddit 会阻止或限制许多网络的未认证 `.json` 请求；没有 OAuth 凭据时预期会出现 `REDDIT_BLOCKED`。
- **API 条款适用**——使用受 Reddit Data API 条款约束，包括商业使用与缓存；部署方负责合规。
- **有意保持只读**——没有投票、发帖、私信或用户上下文 OAuth。

<a id="dev-note"></a>
### 开发笔记

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
