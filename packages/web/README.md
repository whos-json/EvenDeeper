---
description: "Package map for the web access capability family: the search/fetch service, its provider backends, and the model-facing tools that consume them."
kind: "package-group"
---

# web/ — web access capability family

English | [中文](README.zh.md)

## Summary

The `web/` packages let models search the public web and fetch HTTP(S) pages through the `web_search`, `web_fetch` and `web_research` tools. Deployments can choose DeepSeek, SearXNG, Brave or Tavily for search and anonymous HTTP(S) or DeepSeek for fetch, or mount another provider plugin; availability and resource limits depend on the configured provider. Use this family for search and page retrieval, not interactive browsing or per-URL policy enforcement; `tool-reddit` adds read-only Reddit access. Models receive consistent tool behavior, cancellation, and error reporting when providers change.

## Table of Contents

- [Packages](#packages)
- [Web research](#web-research)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Seven packages play the web roles; the subsystem reference owns the exhaustive vocabulary and contracts.

| Package | Role | ctx key |
|---|---|---|
| [`web/`](web/README.md) | Search/fetch service: search and fetch URLs through interchangeable backends, one selection and error policy | `ctx.web` |
| [`web-search-deepseek/`](web-search-deepseek/README.md) | Searches through DeepSeek Messages | registers on `ctx.web` |
| [`web-deepseek-api/`](web-deepseek-api/README.md) | Searches and fetches pages through the DeepSeek Search and Fetch APIs | registers on `ctx.web` |
| [`web-search-open/`](web-search-open/README.md) | Searches through SearXNG, Brave Search or Tavily | registers on `ctx.web` |
| [`web-fetch-http/`](web-fetch-http/README.md) | Fetches public HTTP(S) pages anonymously | registers on `ctx.web` |
| [`tool-web/`](tool-web/README.md) | Exposes `web_search`, `web_fetch` and `web_research` to the model | registers on `ctx.tools` |
| [`tool-reddit/`](tool-reddit/README.md) | Exposes the read-only `reddit` tool | registers on `ctx.tools` |

-----

<a id="web-research"></a>
## Web research

`web_research` answers one question in one call. The model writes 1–8 queries that cover different angles. Every query runs at once, through the provider `web_search` would use plus every other configured non-DeepSeek provider (SearXNG, Brave, Tavily), so results come from a wider pool without adding a billed DeepSeek search. A pinned `searchProvider` keeps the call on that provider alone. Results are merged by URL after tracking parameters and fragments are stripped, ranked by how many queries and providers returned each URL, and capped at two per site so one site cannot fill the list. The top 12 pages are read six at a time through the same fetch provider as `web_fetch`, so its network guard, robots rules and per-host rate limits apply; each page gets 10 seconds, and a page that fails is skipped and reported. The tool cuts each page into passages of up to 900 characters, scores them against the question and queries with BM25, and returns at most 8000 characters, three passages per source, under numbered sources the model cites as `[n]`. The output also names the sites read, the sites that failed, and the sites searched but not read. Page text is marked as untrusted data, as in `web_fetch`. The chat shows the call as "Searched N websites" with one chip per site; it uses a generic globe instead of site icons, so showing the row contacts no site. Limits are `research*` fields in the [`tool-web` config](../../docs/config-catalog.md).

Limits: the passage picker matches words, not meaning, so a page that answers in other words can rank low. Pages that need JavaScript or a login read as little or no text. CJK text is matched by character pairs. A call is never cached, so repeating it repeats the searches and reads.

Credits: the fan-out design (many queries at once, many sites read in parallel, a "Searching N websites" chip row) follows how Codex and ChatGPT search, and the short, passage-level answers with `[n]` citations follow the same research style. Paging, main-content extraction and robots handling follow the MCP reference fetch server. The Brave and Tavily providers follow their MCP servers. BM25 is the standard Robertson and Sparck Jones ranking function.

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the shared vocabulary.

- [Web subsystem](../../docs/subsystems/web.md) — the search/fetch requests and results, provider availability, `WebError`, and the fetch network policy.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
