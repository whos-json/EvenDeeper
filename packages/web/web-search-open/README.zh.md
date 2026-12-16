---
description: "ctx.web 的无密钥与 API 密钥 web 搜索后端：SearXNG 实例、Brave Search 或 Tavily，让 web_search 在任何模型路由上可用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-web-search-open

[English](README.md) | 中文

## 概述

有了 `dsh-web-search-open`，`web_search` 可以在任何模型路由上运行，而不只是 DeepSeek。它在 web 服务（`ctx.web`）上注册三个搜索提供方：`searxng` 通过 JSON API 查询你运行的 SearXNG 实例，无需密钥；`brave-search` 与 `tavily` 从配置中指定名称的环境变量读取 API 密钥，从不从配置本身读取。提供方只有在配置后才可用，因此挂载本包在设置 base URL 或密钥之前不改变任何行为。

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

[base 组合](../../bundle/base/cordis.patch.yml)挂载本包且所有提供方都未配置。配置其中一个：

```yaml
- id: web-search-open
  name: '@deepseek-ai/dsh-web-search-open'
  config:
    searxng:
      baseUrl: http://127.0.0.1:8888   # a SearXNG instance with the json format enabled
```

使用 Brave Search 或 Tavily 时，导出 `BRAVE_API_KEY` 或 `TAVILY_API_KEY`（或用 `brave.apiKeyEnv`／`tavily.apiKeyEnv` 改名）。在非 DeepSeek 模型路由上，`dsh-web` 选择唯一可用的非 DeepSeek 提供方；有多个可用时，用 web 服务的 `searchProvider`（`searxng`、`brave-search` 或 `tavily`）固定一个。没有可用提供方时，`web_search` 返回配置指引，而不是抓取搜索引擎页面。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `timeoutMs` | `30000` | 单次请求超时 |
| `count` | `10` | 每个查询请求的结果数（Brave 上限 20） |
| `userAgent` | `EvenDeeper/<version> (+repo url)` | 发送给每个后端的 `User-Agent` |
| `searxng.baseUrl` | `''` | SearXNG origin；为空时 `searxng` 不可用 |
| `searxng.safesearch` | `1` | `0`、`1` 或 `2` |
| `searxng.language` | `all` | SearXNG 语言代码 |
| `brave.baseUrl` / `brave.apiKeyEnv` | `https://api.search.brave.com` / `BRAVE_API_KEY` | Brave Search API origin 与密钥变量 |
| `tavily.baseUrl` / `tavily.apiKeyEnv` | `https://api.tavily.com` / `TAVILY_API_KEY` | Tavily API origin 与密钥变量 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-web-search-open)列出所有字段。无效值在加载时以 `WebError` 错误码 `WEB_INVALID_CONFIG` 失败。

### 失败与恢复

401 或 403 映射为 `WEB_PROVIDER_AUTH`，429 映射为 `WEB_RATE_LIMITED`，其他失败映射为 `WEB_PROVIDER_ERROR`，超时映射为 `WEB_SEARCH_TIMEOUT`。重定向会被拒绝。只返回 `http(s)` 结果 URL。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置 schema、校验、注册三个提供方 |
| [`src/providers.ts`](src/providers.ts) | 每个后端各一个请求构造与结果映射，以及带截止时间与错误映射的共享 JSON 请求 |

SearXNG 以 `GET {baseUrl}/search?q=…&format=json` 调用；Brave 以带 `X-Subscription-Token` 的 `GET /res/v1/web/search` 调用；Tavily 以带 bearer 密钥的 `POST /search` 调用，并把其答案保留为结果摘要。每个提供方只在其 base URL 或密钥变量已设置时报告可用。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [dsh-web](../web/README.zh.md)——按模型路由选择提供方。
- [dsh-tool-web](../tool-web/README.zh.md)——渲染这些结果的 `web_search` 工具。
- [Web 子系统](../../../docs/subsystems/web.zh.md)——搜索词汇与错误码。

-----

<a id="model-experience"></a>
## 模型体验

间接通过 `dsh-tool-web` 体现，它在搜索结果包装下渲染这些提供方的摘要与来源。

#### KV Cache 影响

不直接造成失效；请求前缀的变化由上述消费方负责。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


- **没有无密钥的公共搜索**——本包不抓取搜索引擎 HTML。没有 SearXNG 实例或 API 密钥时，非 DeepSeek 路由没有搜索。
- **SearXNG 必须允许 json 格式**——许多公共实例禁用或限速该格式；请自行运行实例。
- **没有结果分页**——每个查询只返回第一页。

<a id="dev-note"></a>
### 开发笔记

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
