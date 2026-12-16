---
description: "Keyless and API-key web search backends for ctx.web: a SearXNG instance, Brave Search, or Tavily, so web_search works on any model route."
kind: "package-reference"
---

# @deepseek-ai/dsh-web-search-open

English | [中文](README.zh.md)

## Summary

With `dsh-web-search-open`, `web_search` can run on any model route, not only DeepSeek. It registers three search providers on the web service (`ctx.web`): `searxng` queries a SearXNG instance you run through its JSON API and needs no key; `brave-search` and `tavily` read an API key from an environment variable named in config, never from the config itself. A provider is usable only once it is configured, so mounting the package changes nothing until you set a base URL or a key.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The [base composition](../../bundle/base/cordis.patch.yml) mounts the package with every provider unconfigured. Configure one of them:

```yaml
- id: web-search-open
  name: '@deepseek-ai/dsh-web-search-open'
  config:
    searxng:
      baseUrl: http://127.0.0.1:8888   # a SearXNG instance with the json format enabled
```

For Brave Search or Tavily, export `BRAVE_API_KEY` or `TAVILY_API_KEY` (or rename the variable with `brave.apiKeyEnv` / `tavily.apiKeyEnv`). On a non-DeepSeek model route `dsh-web` picks the single usable non-DeepSeek provider; with several usable, pin one with the web service's `searchProvider` (`searxng`, `brave-search` or `tavily`). With none usable, `web_search` answers with setup guidance instead of scraping a search engine.

| Field | Default | Meaning |
|---|---|---|
| `timeoutMs` | `30000` | Per-request timeout |
| `count` | `10` | Results requested per query (Brave caps it at 20) |
| `userAgent` | `EvenDeeper/<version> (+repo url)` | `User-Agent` sent to every backend |
| `searxng.baseUrl` | `''` | SearXNG origin; empty leaves `searxng` unusable |
| `searxng.safesearch` | `1` | `0`, `1` or `2` |
| `searxng.language` | `all` | SearXNG language code |
| `brave.baseUrl` / `brave.apiKeyEnv` | `https://api.search.brave.com` / `BRAVE_API_KEY` | Brave Search API origin and key variable |
| `tavily.baseUrl` / `tavily.apiKeyEnv` | `https://api.tavily.com` / `TAVILY_API_KEY` | Tavily API origin and key variable |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-web-search-open) lists every field. Invalid values fail at load with `WebError` code `WEB_INVALID_CONFIG`.

### Failures and recovery

A 401 or 403 maps to `WEB_PROVIDER_AUTH`, 429 to `WEB_RATE_LIMITED`, other failures to `WEB_PROVIDER_ERROR`, and the deadline to `WEB_SEARCH_TIMEOUT`. Redirects are refused. Only `http(s)` result URLs are returned.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, validation, registration of the three providers |
| [`src/providers.ts`](src/providers.ts) | One request builder and result mapper per backend, plus the shared JSON request with deadline and error mapping |

SearXNG is called as `GET {baseUrl}/search?q=…&format=json`; Brave as `GET /res/v1/web/search` with `X-Subscription-Token`; Tavily as `POST /search` with a bearer key, keeping its answer as the result summary. Each provider reports itself available only when its base URL or key variable is set.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [dsh-web](../web/README.md) — provider selection per model route.
- [dsh-tool-web](../tool-web/README.md) — the `web_search` tool that renders these results.
- [Web subsystem](../../../docs/subsystems/web.md) — the search vocabulary and error codes.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-web`, which renders these providers' summaries and sources under its search-result wrapper.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


- **No keyless public search** — the package does not scrape search-engine HTML. Without a SearXNG instance or an API key, non-DeepSeek routes have no search.
- **SearXNG must allow the json format** — many public instances disable it or rate-limit it; run your own.
- **No result paging** — each query returns the first page only.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
