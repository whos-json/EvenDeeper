---
description: "web 访问能力家族的包映射：搜索与抓取服务、其提供方后端，以及消费它们的面向模型工具。"
kind: "package-group"
---

# web/：web 访问能力家族

[English](README.md) | 中文

## 概述

`web/` 包让模型通过 `web_search`、`web_fetch` 与 `web_research` 工具搜索公共 web 和抓取 HTTP(S) 页面。部署可为搜索选择 DeepSeek、SearXNG、Brave 或 Tavily，并通过匿名 HTTP(S) 或 DeepSeek 抓取页面，也可挂载其他提供方插件；可用性与资源上限取决于配置的提供方。该家族用于搜索和页面检索，不用于交互式浏览或逐 URL 策略执行；`tool-reddit` 提供只读的 Reddit 访问。提供方变化时，模型仍能获得一致的工具行为、取消与错误报告。

## 目录

- [包](#packages)
- [网页研究](#web-research)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

七个包分别承担 web 角色；完整词汇与约定以子系统参考文档为准。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`web/`](web/README.zh.md) | 搜索与抓取服务：通过可互换的后端搜索与抓取 URL，统一选择与错误策略 | `ctx.web` |
| [`web-search-deepseek/`](web-search-deepseek/README.zh.md) | 通过 DeepSeek Messages 搜索网页 | 注册到 `ctx.web` |
| [`web-deepseek-api/`](web-deepseek-api/README.zh.md) | 通过 DeepSeek Search 与 Fetch API 搜索和抓取网页 | 注册到 `ctx.web` |
| [`web-search-open/`](web-search-open/README.zh.md) | 通过 SearXNG、Brave Search 或 Tavily 搜索 | 注册到 `ctx.web` |
| [`web-fetch-http/`](web-fetch-http/README.zh.md) | 匿名抓取公开 HTTP(S) 页面 | 注册到 `ctx.web` |
| [`tool-web/`](tool-web/README.zh.md) | 向模型公开 `web_search`、`web_fetch` 与 `web_research` | 注册到 `ctx.tools` |
| [`tool-reddit/`](tool-reddit/README.zh.md) | 公开只读 `reddit` 工具 | 注册到 `ctx.tools` |

-----

<a id="web-research"></a>
## 网页研究

`web_research` 用一次调用回答一个问题。模型写 1–8 条覆盖不同角度的查询。所有查询同时运行，经过 `web_search` 会用的提供方，以及其他每个已配置的非 DeepSeek 提供方（SearXNG、Brave、Tavily），因此结果来自更大的池子，又不会额外产生计费的 DeepSeek 搜索。固定了 `searchProvider` 时，调用只走该提供方。结果去掉跟踪参数和片段后按 URL 合并，按返回该 URL 的查询数与提供方数排序，每个站点最多保留两条，避免一个站点占满列表。排名前 12 的页面经由与 `web_fetch` 相同的抓取提供方读取，每次六个，因此其网络防护、robots 规则和逐主机限速同样生效；每个页面限时 10 秒，失败的页面会被跳过并报告。工具把每个页面切成最多 900 字符的段落，用 BM25 按问题与查询打分，在编号来源下返回最多 8000 字符、每个来源最多三段，模型以 `[n]` 引用。输出还列出已读取的站点、读取失败的站点，以及搜索到但未读取的站点。页面文本与 `web_fetch` 一样标为不可信数据。聊天界面把调用显示为「已搜索 N 个网站」，每个站点一个标签；标签使用通用地球图标而非站点图标，因此显示这一行不会访问任何站点。各项上限是 [`tool-web` 配置](../../docs/config-catalog.zh.md)中的 `research*` 字段。

局限：段落挑选按词匹配而非语义，用别的说法回答问题的页面可能排名靠后。需要 JavaScript 或登录的页面读不到或只读到很少文本。CJK 文本按相邻字符对匹配。调用不做缓存，重复调用会重复搜索和读取。

致谢：扇出设计（同时发多条查询、并行读取多个站点、「正在搜索 N 个网站」标签行）参照 Codex 与 ChatGPT 的搜索方式，带 `[n]` 引用的简短段落级回答也沿用同一研究风格。分页、正文提取与 robots 处理参照 MCP 参考 fetch 服务器。Brave 与 Tavily 提供方参照它们的 MCP 服务器。BM25 是 Robertson 与 Sparck Jones 的标准排序函数。

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考文档了解共享词汇。

- [web 子系统](../../docs/subsystems/web.zh.md)——搜索与抓取的请求和结果、提供方可用性、`WebError` 与抓取网络策略。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
