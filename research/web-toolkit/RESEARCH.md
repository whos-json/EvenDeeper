# EvenDeeper web toolkit: research and design

**Research brief, 16 December 2026.** Sources were read on github.com and raw.githubusercontent.com through web fetch. Nothing was cloned, installed or run. Local facts come from this checkout at commit `fbb1dfc1`, including uncommitted changes. Claims marked *[unverified]* could not be confirmed from a primary source. Reddit policy claims come from secondary sources because Reddit's own sites refused automated fetches; see [section 4](#4-reddit-api-terms).

## 1. Conclusions

1. **The local `web_fetch` has no SSRF protection, and two places say it does.**
   - `packages/bundle/base/cordis.patch.yml` (the comment above the `web` row) and `packages/web/web-fetch-http/src/policy.ts:45` both claim that anonymous fetch accepts only public destinations, resolves every destination, and pins each connection.
   - The code does none of this. `HttpFetchProvider.requestOnce` calls undici `fetch` directly.
   - `docs/subsystems/web.md` ("Fetch network policy") correctly says that loopback, private and metadata hosts are reachable.
   - The test `web-fetch-http/tests/fetch-http.spec.ts:404` asserts that fetching `localhost` and `127.0.0.1` succeeds.
   - The shipped presets expose `web_fetch` without per-call confirmation.
   - **This is the highest-value fix:** block non-public addresses, check every redirect hop, and pin the resolved address at connect time.
2. **Do not build a native browser.** `packages/experimental/browser-use-playwright-mcp` already runs `@playwright/mcp` 0.0.80 per Session with `--isolated --headless --browser chromium`. Harden that provider and promote it rather than writing a new one.
3. **Reddit should not be a native tool.**
   - Secondary reports say Reddit announced on 2026-09-30 that it will close its public Data API: no new access after 2026-10-31, unregistered apps losing access from 2027-01-12, and full closure in March 2027.
   - Unauthenticated `.json` access is reportedly blocked or unreliable already.
   - At most, document an optional OAuth MCP server with its write tools denied.
4. **Add a no-key search provider behind the existing `ctx.web` seam: SearXNG.** Do not add DuckDuckGo HTML scraping natively, because it is ToS-grey. It stays available to users who choose an MCP server.
5. **`web_fetch` needs paging and main-content extraction.** Today it returns the turndown rendering of the whole page, with no way to continue past the cap. Add `start_index`/`max_length` (as in the reference `fetch` server) and a Readability-style main-content mode.
6. **EvenDeeper cannot read Claude Code's `.mcp.json` / `mcpServers` format.** Servers are configured as `dsh-mcp-client` rows or `dsh-mcp-manager` `servers.<name>` entries. Only ACP's `newSession({mcpServers})` array is accepted. A small, explicit importer would close the gap.

## 2. What EvenDeeper already has

| Area | Package / file | Current behaviour | Gaps |
|---|---|---|---|
| Search tool | `packages/web/tool-web/src/search.ts` | **`web_search`** `{queries: string[] (1–10, required)}`. Queries are de-duplicated and fanned out concurrently; sources are merged and capped at `searchMaxResults` (10). Timeout 30 s by default (60 s in the base preset). | No domain, freshness or count arguments. Providers are DeepSeek only (`deepseek-official` Messages search, `deepseek-search-api`); there is no keyless provider. |
| Fetch tool | `packages/web/tool-web/src/fetch.ts` | **`web_fetch`** `{url: string (required)}`. HTML goes through turndown with GFM (domino DOM). Hidden, script and style nodes are dropped. Nesting deeper than 512 is passed through raw. The whole output is capped at `fetchMaxOutputChars` (200,000), with the footer "Content truncated. Fetch a more specific URL…". An untrusted-content notice is prepended, and the system prompt tells the model to treat the content as data. | No paging (`start_index`) and no main-content extraction, so navigation and boilerplate are kept. There is no `raw` switch. |
| Fetch transport | `packages/web/web-fetch-http/src/{provider,policy}.ts` | HTTP(S) only, no credentials in the URL, URL length ≤ 2048. Same-origin redirects only, at most 5 (a cross-origin redirect tells the model to retry directly). 5 MB byte cap and 100,000-character cap on the decoded body, applied before conversion. 30 s timeout. Content types: html/text/json/xml. UA `deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)`. Proxy through the process dispatcher. Error codes are `WEB_*`. | **No private-network blocking or DNS pinning** (see conclusion 1). No robots.txt. No per-host rate limit. No cache. The character cap applies to raw HTML, so large pages lose their end before Markdown conversion. No PDF. |
| Remote fetch | `packages/web/web-deepseek-api` | DeepSeek Fetch API provider (`deepseek-fetch-api`). Credential-bearing requests reject redirects (rule in `packages/web/AGENTS.md`). | Not applicable. |
| Web seam | `packages/web/web` | `ctx.web` provider registry with explicit selection; ambiguity is an error. | A good place for new providers. |
| Browser (experimental) | `packages/experimental/browser-use-playwright-mcp` | Pinned `@playwright/mcp` 0.0.80, launched with `--browser chromium --isolated [--headless]` or `--cdp-endpoint` in attach mode. Clears inherited `PLAYWRIGHT_MCP_*` variables. Runs one MCP connection per live Session through `browser-use-runtime`. Opt-in. | No origin allow/block lists, no capability gating, and no deny list for `browser_evaluate` / `browser_run_code_unsafe` / `browser_file_upload`. The pinned version is old: current upstream renamed `ref` to `target` *[confirm against 0.0.80]*. |
| Browser (others) | `browser-use-chrome-devtools-mcp`, `browser-use-stagehand-native` | Alternative providers; one browser-use provider can be active at a time. Stagehand tools: `stagehand_navigate {pageId?, url}`, `stagehand_act`, `stagehand_observe {pageId?, instruction}`, `stagehand_extract {pageId?, instruction, schema?}`, `stagehand_screenshot {pageId?, fullPage=false}`, `stagehand_tabs`. Stagehand needs a separate model key. | Not applicable. |
| Preview skill | `packages/preset/agent-preset/skills/evendeeper-preview/check.mjs` | `playwright-core` ^1.66 launches headless Chrome. Context routes abort every cross-origin request, redirect and WebSocket. Checks run at 390 and 1440 px with separate storage, and screenshots go to an evidence directory. | A good pattern for "route-level same-origin" enforcement; reuse it for the browser provider's local-dev mode. |
| Computer use | `packages/computer-use/*` | Desktop control through `cua_run_code`, `cua_get_api_reference` and `cua_reset`. The `cua-mcp` profile serves these over MCP. | Out of scope for web; do not route web browsing through desktop control. |
| MCP client | `packages/mcp/mcp-client` | Row config: `serverName`, `transport: stdio\|streamable-http`, `command/args/env/cwd` or `url/headers`, `toolLoading: eager\|on-demand`, timeouts, reconnect, `${credential:REF}` templates. Tools are named `mcp__<serverName>__<tool>`, as in Claude Code. | **No `.mcp.json` / `mcpServers` import**, no legacy SSE transport, and no per-server tool allow/deny list in the client. Permission rules (`packages/guard/tool-permission-rules`) are the place for that. |
| MCP manager | `packages/mcp/mcp-manager` | `config.servers.<name>: {transport, command/args/env/cwd \| url/headers, enabled}`, editable live through Settings. | The natural target for an importer. |
| Catalog | `docs/tool-catalog.md` | Web section: `web_fetch` and `web_search` only. Stagehand tools appear under experimental. | Needs updating with any schema change (generated). |

## 3. Per-repo findings

### 3.1 Summary table

| Repo | Licence | Tools (key args, defaults) | Extraction / rendering | Paging / truncation | Rate limit, robots, UA, cache | Auth | SSRF | Best idea |
|---|---|---|---|---|---|---|---|---|
| **modelcontextprotocol/servers `src/fetch`** (Python, v2026.12.11) | MIT | `fetch {url (req), max_length=5000 (1–999999), start_index=0, raw=false, timeout_ms=30000 (100–600000)}`. Also a `fetch` prompt with `url`. | Mozilla Readability.js through Node when available (auto `npm install` on first use; `--no-readability-js` disables it). Otherwise readabilipy, then markdownify. Runs in a worker with time and memory limits. No JS rendering. | A `Contents of {url}:` header. When more remains, an `<error>` block names the exact `start_index` for the next call. Past the end it says "No more content available." | No rate limit, retry or cache. Robots.txt (Protego) applies **only to autonomous tool calls**, never to the user prompt. Each redirect hop is checked against its own origin's robots.txt. A robots.txt answering 401, 403 or 5xx means refuse. Override with `--ignore-robots-txt`. Separate UAs: `ModelContextProtocol/1.0 (Autonomous; +…)` vs `(User-Specified; +…)`. | None | **Yes.** Blocks loopback, private, link-local, metadata, CGNAT, multicast and documentation ranges on every hop, with DNS pinning at connect. Overrides: `--allow-private-ips`, `--allowed-hosts`. Proxies bypass the protection (documented). 5 MiB body cap. | Autonomous vs user-initiated split; continuation message naming the next `start_index`; hop-by-hop SSRF with pinning. |
| **firecrawl/firecrawl-mcp-server** (moved from mendableai, v3.43.1) | MIT | 34 tools. Core: `firecrawl_scrape {url, formats[], onlyMainContent, includeTags[], excludeTags[], waitFor, actions[], mobile, location, proxy, maxAge, …}`, `firecrawl_map {url, search?, sitemap: include\|skip\|only, includeSubdomains?, limit?}`, `firecrawl_search {query, limit, lang, country, sources, scrapeOptions}`, `firecrawl_crawl {url, maxDiscoveryDepth, limit, includePaths, excludePaths, …}` *[crawl schema unverified]*, `firecrawl_extract/agent/interact`, monitors. | All server-side in the hosted or self-hosted Firecrawl backend (headless browser, actions). The MCP layer is a thin client. | Search responses are fitted to a byte budget. | Retries live in the SDK. Robots.txt and UA are handled by the backend. Caching uses the API's `maxAge`/`storeInCache`. Keyless hosted use is IP rate-limited. | `FIRECRAWL_API_KEY`, or `FIRECRAWL_API_URL` for self-hosting | None in the MCP layer (left to the backend) *[unverified]*. HTTP mode has a Host allowlist. | **Safe mode** removes risky parameters (interactive actions, profile saves) from the advertised schema. `onlyMainContent` plus include/exclude tags. |
| **brave/brave-search-mcp-server** (v2.2.0; predecessor in `modelcontextprotocol/servers-archived`) | MIT | `brave_web_search {query (≤400 chars/50 words), count 1–20=10, offset ≤9, country=US, search_lang=en, safesearch=moderate, freshness pd\|pw\|pm\|py\|range, result_filter, goggles, extra_snippets}`. Also `brave_local_search`, `brave_news_search` (count=20, freshness=pd), `brave_image_search`, `brave_video_search`, `brave_place_search`, `brave_answers`, `brave_llm_context {query, maximum_number_of_tokens 1024–32768, maximum_number_of_urls, …}`, and the deprecated `brave_summarizer`. | Snippets and token-budgeted context come from the API. | Uses `count`/`offset`. | The archived version had a naive limit of 1/s and 15,000/month that never reset. The current version has no client-side limit *[unverified]*. | `BRAVE_API_KEY` or `BRAVE_API_KEY_FILE` | Not applicable (API only). HTTP mode has Origin and Host allowlists. | `enabled/disabled tools` lists. **Token-budgeted search context** (`brave_llm_context`). |
| **tavily-ai/tavily-mcp** (v0.2.23) | MIT | `tavily_search {query, search_depth basic\|advanced\|fast\|ultra-fast=basic, topic general\|news, time_range, start_date, end_date, max_results 5–20=5, include_raw_content=false, include_domains[], exclude_domains[], country, exact_match}`, `tavily_extract {urls[], extract_depth=basic, format markdown\|text=markdown, query? (rerank)}`, `tavily_crawl {url, max_depth=1, max_breadth=20, limit=50, instructions, select_paths[], allow_external=true}`, `tavily_map`, `tavily_research {input, model mini\|pro\|auto}` (polled), `tavily_feedback`. | Server-side. | Crawl output keeps 200 characters per page. | No retry or timeout. Surfaces "Retry after: Ns" to the model. The `DEFAULT_PARAMETERS` env var overrides caller arguments (a gotcha). | `TAVILY_API_KEY`. The remote server URL can carry the key as a query parameter (the README warns about this). | Not applicable | **`query`-guided extraction**: rerank the chunks of a fetched page against intent. Operator-pinned defaults. Surface Retry-After. |
| **microsoft/playwright-mcp** (tools now in `microsoft/playwright` `packages/playwright-core/src/tools/backend/`) | Apache-2.0 | See [3.2](#32-playwright-mcp-accessibility-snapshot-design). | Accessibility snapshot (`ariaSnapshot` in `ai` mode) rendered as YAML with `[ref=eN]`. Real Chromium, Firefox or WebKit. | Action responses link a full-snapshot `.yml` file and inline a diff only when it is ≤ 4,000 characters and smaller than the full snapshot. `depth`/`target` limit snapshot size. | Default timeouts: action 5 s, navigation 60 s, settle 500 ms. | None | **Not a security boundary** (stated). Origin lists are request routes and do not cover redirects. `file://` is blocked and file paths are limited to workspace roots by default. | Ref-or-selector `target` with actionable stale-ref errors; snapshot diffs; settle-aware waits; modal states as blockers; capability gating; `_unsafe` naming; secrets by name. |
| **adhikasp/mcp-reddit** | MIT | `fetch_reddit_hot_threads {subreddit, limit=10}`, `fetch_reddit_post_content {post_id, comment_limit=20, comment_depth=3}` | redditwarp (async); comments sorted `top` | "more" stubs ignored | No own limit or cache. Default redditwarp UA (non-compliant). | Optional client ID, secret and refresh token (passed by position, so a missing variable shifts the rest) | Not applicable | Indented comment-tree rendering with depth and limit knobs. |
| **Hawstein/mcp-server-reddit** | MIT | `get_frontpage_posts {limit=10}`, `get_subreddit_info`, `get_subreddit_{hot,new,rising}_posts {subreddit_name, limit}`, `get_subreddit_top_posts {…, time hour…all}`, `get_post_content {post_id, comment_limit=10, comment_depth=3 (ignored, a bug)}`, `get_post_comments {post_id, limit}` | redditwarp sync client with redditwarp's built-in shared installed-app client ID | "more" stubs ignored | No own limit. redditwarp documents about 996 requests per 600 s per client ID. | None (shared ID) | Not applicable | Clean listing-per-sort tool split. |
| **jordanburke/reddit-mcp-server** (TS) | MIT | 25 tools. Read: `browse_subreddit {subreddit?, sort hot\|new\|top\|rising\|controversial, time_filter=week, limit 1–100=10, after?}`, `get_post_comments {post_id, subreddit, sort best…qa, limit 1–500=100}`, `get_more_comments {link_id, comment_ids[]}`, `search_reddit {query, subreddit?, sort, time_filter=all, limit, type link\|sr\|user, after?}`, user, subreddit and flair tools. Write: `create_post`, `reply_to_post`, `edit_*`, `delete_*`, `save/unsave`. | Plain fetch. OAuth (`oauth.reddit.com`) when credentials exist. Keyless mode uses RSS (now dead) and the Arctic Shift archive. | "more" IDs are collected and the model is told to call `get_more_comments` (≤100 IDs, `/api/morechildren`). | Retries 429s (Retry-After, then `x-ratelimit-reset`, then exponential up to 60 s), up to 3 attempts. 50 MB LRU cache of GET responses. Builds a compliant UA when a username is set. Safe mode adds a 2–5 s write delay plus duplicate detection. | client_credentials or password grant | Not applicable | **"more" expansion handed back to the model as an explicit follow-up call.** Retry-After-aware backoff. |
| **Arindam200/reddit-mcp** (PRAW) | MIT | `get_top_posts {subreddit, time_filter=week, limit=10, include_comments=false, comment_replace_more_limit=0}`, `get_submission_by_url/id`, `search_posts`, user and subreddit info. Write: `create_post`, `reply_to_post`, `reply_to_comment`, `join_subreddit` (gated on a successful login). | PRAW `replace_more(limit)` | "more" dropped by default | PRAW's built-in rate handling. UA `RedditMCPServer v1.0` (non-compliant). | Read-only with client ID and secret; write with password | Not applicable | **Write tools refuse unless explicitly authenticated** (`@require_write_access`). |
| **GridfireAI/reddit-mcp** (PRAW) | MIT | `get_comments_by_submission {submission_id, replace_more=true}`, `get_comment_by_id`, `search_posts {subreddit_name, query, sort, syntax, time_filter}`, `get_submission`, `get_subreddit`, `search_subreddits` | PRAW app-only | `replace_more()` expands everything (unbounded) | None of its own | client ID and secret | Not applicable | Read-only by construction. |
| **nickclyde/duckduckgo-mcp-server** | MIT | `search {query, max_results=10, region=""}`, `fetch_content {url, start_index=0, max_length=8000, parse_mode text\|main\|markdown}`, `expand_link {token}` | HTML scrape of DuckDuckGo. An optional curl_cffi backend impersonates Chrome's TLS fingerprint (ToS-grey). | `start_index`/`max_length` | 30 rpm search and 20 rpm fetch, optional per-host cap. Honours 429 Retry-After (≤30 s) with 1 retry. LRU cache of 64 entries for 300 s. Long URLs are replaced by `ref://` tokens. | None | **Yes**, on each hop | **Per-host rate limit plus a short TTL cache**; URL tokenisation to save tokens. |
| **ihor-sokoliuk/mcp-searxng** | MIT | `searxng_web_search {query, pageno=1, pages 1–5, time_range, language=all, safesearch 0\|1\|2, num_results 1–20, categories, engines, include_domains, exclude_domains, result_detail full\|compact}`, `web_url_read {url, startChar=0, maxLength, section, paragraphRange, readHeadings}` | Extraction library not named *[unverified]* | JSON output has `truncated` plus a hint giving the next `startChar`. Section and paragraph-range targeted reads. | Not applicable | `SEARXNG_URL` (self-hosted instance) | Private-URL blocking claimed *[unverified]* | **Read by heading section or paragraph range** instead of only by offset. |

**Libraries.**
- **@mozilla/readability (Apache-2.0):** needs jsdom or linkedom. Its output is not sanitised, so drop it into turndown only. Provides an `isProbablyReaderable` pre-check.
- **defuddle (MIT):** Readability alternative with Markdown output and schema.org metadata. Works with linkedom.
- **trafilatura (Apache-2.0 since v1.8; GPLv3 earlier):** Python only, so it does not fit.
- **robots-parser (npm, MIT):** `isAllowed`, `getCrawlDelay`, `getSitemaps`.
- **Protego:** Python. Licence believed BSD-3 *[unverified]*.
- **turndown (MIT):** already a dependency.
- I could not read the awesome-mcp-servers search section: the README is about 1.8 MB and only the first 100 KB was fetchable. The alternatives above come from direct repo reads.

### 3.2 Playwright MCP accessibility-snapshot design

**Snapshot.**
- `browser_snapshot {target?, depth?, boxes?, filename?}` returns YAML lines such as `- button "Submit" [ref=e12] [cursor=pointer]` *[exact line format from memory]*.
- Frame refs look like `f1e3`.
- Refs are bound to elements and persist across snapshots. The diff code aligns siblings by ref identity.
- A stale ref gives an error telling the model to take a new snapshot. A pasted `[ref=e5]` line is recognised and the ref suggested.

**Element tools.** These take `target` (a ref or a CSS or Playwright locator) plus an optional human-readable `element` description, which is used for permission prompts:
- `browser_click {target, doubleClick?, button?, modifiers?}`
- `browser_type {target, text, submit?, slowly?}`
- `browser_fill_form {fields[{name, type textbox|checkbox|radio|combobox|slider, target, value}]}`
- `browser_select_option {target, values[]}`
- `browser_hover`
- `browser_drag {startTarget, endTarget}`
- `browser_drop {target, paths?|data?}`

**Other core tools.**
- `browser_navigate {url}`, `browser_navigate_back`
- `browser_press_key {key}`
- `browser_wait_for {time? (s, ≤30), text?, textGone?}`
- `browser_tabs {action list|new|close|select, index?, url?, isolatedContext?}`
- `browser_console_messages {level=info, all?}`
- `browser_network_requests {static=false, filter?, all?}`, `browser_network_request {index, part?}`
- `browser_file_upload {paths?}`
- `browser_handle_dialog {accept, promptText?}`
- `browser_evaluate {function, target?, format?}`
- `browser_run_code_unsafe {code}` (the README calls it equivalent to RCE)
- `browser_take_screenshot {type?, fullPage?, target?, scale css|device}`
- `browser_find {text|regex}`, `browser_emulate_media`, `browser_resize`, `browser_close`

**Capability-gated tools.**
- `vision`: `browser_mouse_{click,move,drag}_xy`, mouse down/up, wheel
- `pdf`: `browser_pdf_save`
- `testing`: verify and locator tools
- `network`: routes, offline mode
- `storage`: cookies, local and session storage, storage state
- `devtools`: tracing, video
- `browser_install` was removed. The current README has no `--save-trace` flag.

**Action response.** Sections appear in this order:
1. Result or Error
2. Generated Playwright code
3. Open tabs
4. Page (URL, title, status, console counts)
5. Modal state, naming the tool that clears it
6. `Snapshot rN` as a file link
7. "Snapshot changes since rM" as a diff of ≤ 4 KB
8. Events

Every input action is followed by a settle wait: 500 ms, `load` (≤10 s) if the action navigated, and otherwise in-flight document/XHR/fetch requests (≤5 s).

**Security options.**
- `--allowed-origins` / `--blocked-origins` take semicolon-separated globs; the blocklist is checked first. Documented as not a security boundary and not covering redirects.
- `--isolated` keeps the profile in memory. **The default is a persistent per-workspace profile** under `%LOCALAPPDATA%\ms-playwright-mcp` (the CLI help text conflicts with this).
- Browser profile and state: `--user-data-dir`, `--storage-state`.
- **Headed by default**; pass `--headless` to change.
- Browser launch: `--sandbox` / `--no-sandbox`, `--ignore-https-errors`, `--proxy-server`, `--block-service-workers`.
- Capabilities and output: `--caps`, `--image-responses allow|omit|only`, `--snapshot-mode full|none`, `--output-dir`.
- Secrets and redaction: `--secrets <dotenv>` (the model passes a NAME and the server substitutes the value and redacts it), `--redact-url-params`.
- `--allow-unrestricted-file-access` lifts the workspace-root and `file://` blocks.
- `--allowed-hosts` guards the HTTP transport against DNS rebinding.
- `--extension` and `--cdp-endpoint` attach to the user's real browser.

## 4. Reddit API terms

### Public JSON endpoints

These are the endpoints the surveyed servers use, kept for reference only.

**Listings.**
- Paths: `/r/{sr}/{hot|new|rising|top|controversial}.json`.
- Parameters: `limit` (≤100), `t=hour|day|week|month|year|all` (top and controversial only), `after`/`before` (fullname cursors such as `t3_abc`), `raw_json=1` (unescaped HTML; none of the surveyed servers sends it).

**Comments.**
- Path: `/r/{sr}/comments/{id}.json` or `/comments/{id}.json`.
- Parameters: `sort=confidence|top|new|controversial|old|qa`, `limit`, `depth`.
- The response is a two-element array: the post listing, then the comment listing.
- Truncated branches appear as `kind: "more"` objects whose `children` lists IDs.
- Expand them with `GET /api/morechildren?api_type=json&link_id=t3_…&children=id1,id2,…`, at most 100 IDs per call. Do not call it concurrently: redditwarp notes that parallel calls trigger 429s.

**Search and users.**
- Search: `/search.json` or `/r/{sr}/search.json?q=&sort=relevance|hot|top|new|comments&t=&restrict_sr=1&type=link|sr|user`.
- Users: `/user/{u}/about.json` and `/user/{u}/{submitted|comments}.json`.
- Authenticated requests use the same paths on `https://oauth.reddit.com` with a bearer token.

### Terms and limits

**User-Agent.** Required format: `<platform>:<app ID>:<version string> (by /u/<username>)`. Generic or spoofed UAs are throttled or banned. This is verified on Reddit's archived GitHub API wiki (<https://github.com/reddit-archive/reddit/wiki/API>). That wiki also documents the `X-Ratelimit-Used`, `X-Ratelimit-Remaining` and `X-Ratelimit-Reset` headers.

**Rate limit.** Widely quoted from the Data API Wiki: 100 queries per minute per OAuth client ID, averaged over 10 minutes. Traffic without OAuth is reportedly blocked and not covered by that limit. *[Secondary source; the official page returned 403.]*

**Access and shutdown timeline.** All dates are from secondary reporting (unite.ai, TechRepublic, CPO Magazine, and the jordanburke README):

| Date | Event |
|---|---|
| 2025-11-11 | Responsible Builder Policy ends self-service API keys; new apps need approval. |
| 2026-09-30 | Reddit announces the move of Data API apps to its Developer Platform (Devvit). |
| 2026-10-31 | No new access requests accepted. |
| 2026-11-13 | RSS support ends. |
| 2027-01-12 | Unregistered apps begin losing access. |
| March 2027 | Public access closes. |

**Use restrictions.**
- Commercial use requires a written agreement.
- The Data API Terms bar training ML/AI models on user content without rightsholders' express permission.
- Developers must delete stored content once it is deleted on Reddit. *[Secondary.]*

**Pages to cite** (verify by hand before any compliance decision):
- <https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki>
- <https://redditinc.com/policies/data-api-terms>
- <https://redditinc.com/policies/developer-terms>
- <https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy>

**Implication.** A native Reddit tool would need its own approved client ID and a compliant UA, and it would stop working in about three months. **Do not build one.**

## 5. Licences and reuse

All surveyed servers are MIT except playwright-mcp (Apache-2.0). Both licences are compatible with EvenDeeper.

**Policy: reuse ideas and schemas, not code.** Paraphrased schemas and behaviour are not copyrightable expression; tool names that match upstream (such as `start_index`) are fine. If any code is copied verbatim (for example an IP range table), keep the MIT/Apache notice in the file header and add a `NOTICE` entry for the Apache-2.0 material.

| Source | Reuse | What |
|---|---|---|
| mcp fetch (MIT) | Ideas | Autonomous/manual split, robots-per-hop, continuation wording, SSRF ranges list, refuse on robots 401/403/5xx |
| playwright-mcp (Apache-2.0) | Use as a dependency (already pinned); ideas | Keep consuming it through MCP; borrow the target/ref, diff and capability-gating ideas for docs and policy |
| firecrawl, tavily, brave (MIT) | Ideas only (hosted APIs) | Safe-mode schema stripping, `onlyMainContent`, `query`-guided extraction, token budgets, Retry-After surfacing |
| duckduckgo-mcp (MIT) | Ideas | Per-host token bucket, 5-minute LRU cache |
| mcp-searxng (MIT) | Ideas; optional MCP | Section/paragraph reads; SearXNG JSON API shape for a native provider |
| Reddit servers (MIT) | Optional MCP only | jordanburke's server is the strongest if a user insists; deny its write tools |
| @mozilla/readability (Apache-2.0), defuddle (MIT), robots-parser (MIT), linkedom (ISC) *[linkedom licence unverified]* | npm dependencies | Pick **one** extractor. Readability on linkedom is the conservative choice; defuddle if its Markdown and metadata quality wins a benchmark. |

## 6. Proposed unified toolkit

### 6.1 Final tool list

| Tool | Status | Where | Schema |
|---|---|---|---|
| `web_search` | **Keep name and schema** | native `tool-web` | `{queries: string[1..10]}`, unchanged so recorded sessions and replays stay valid. A domain filter, if added later, should be optional: `site?: string`. |
| `web_fetch` | **Extend (backward compatible)** | native `tool-web` + `web-fetch-http` | Below. |
| `mcp__playwright-mcp__browser_*` | Promote experimental provider | `browser-use-playwright-mcp` (MCP child) | Upstream schemas. Allowed by default: `navigate`, `navigate_back`, `snapshot`, `click`, `type`, `fill_form`, `select_option`, `hover`, `press_key`, `wait_for`, `tabs`, `take_screenshot`, `console_messages`, `network_requests`, `handle_dialog`, `resize`, `close`. Denied by default: `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload`, `browser_drop`, every `--caps` tool. |
| `mcp__<name>__*` | Optional, user-configured | `mcp-manager` | Firecrawl, Tavily, Brave, SearXNG, DuckDuckGo or Reddit servers added by the user; see [6.5](#65-mcp-import-claude-code-mcpjson). |

`web_fetch` after the change:

```json
{
  "url":         {"type": "string", "required": true, "description": "HTTP(S) URL to fetch."},
  "start_index": {"type": "integer", "minimum": 0, "default": 0, "description": "Character offset into the rendered text; use the value given in a truncation notice to continue."},
  "max_length":  {"type": "integer", "minimum": 1000, "maximum": 50000, "default": 20000, "description": "Maximum characters to return in this call."},
  "format":      {"type": "string", "enum": ["main", "full", "raw"], "default": "main", "description": "main: readable article content as Markdown; full: whole page as Markdown; raw: undecorated source text."}
}
```

**Behaviour changes.**
- The footer changes from "Fetch a more specific URL…" to `Content truncated at {end} of {total} characters. Call web_fetch with start_index={end} to continue.`
- `main` falls back to `full` when the extractor rejects the page (for example when `isProbablyReaderable` is false or the output is empty), and the header says so.
- PDF stays unsupported in this step.

**Deliberately left out of the schema.** No `timeout` argument: timeouts remain deployment policy, which matches the current tool-web design. No `query` rerank and no `section` read yet. Add them only if an evaluation shows they are needed.

**Naming.** No `web_scrape`, `web_crawl`, `web_map` or `browser_*` duplicates are added natively. `web_fetch` with `format` covers scraping, and the MCP browser covers rendering JavaScript pages.

### 6.2 Architecture

```
model ── web_search ─┐            ┌─ deepseek-official / deepseek-search-api (existing)
                     ├─ ctx.web ──┼─ searxng (NEW, optional, keyless; needs SEARXNG_URL)
model ── web_fetch ──┘            └─ http (web-fetch-http, HARDENED) ── netguard (NEW module) ── undici Agent with pinned lookup
                                                                     ├─ robots (robots-parser, per-origin cache)
                                                                     ├─ host rate limiter (token bucket)
                                                                     └─ response cache (LRU, TTL) → extractor (readability|turndown)
model ── mcp__playwright-mcp__* ── browser-use-runtime ── @playwright/mcp (isolated, headless, origin lists, denied tools)
model ── mcp__<user>__* ── mcp-manager ── mcp-client (stdio / streamable-http)  ◄── import from .mcp.json (explicit, NEW)
```

**Native pieces.**
- Fetch hardening in `web-fetch-http`.
- Extraction and paging in `tool-web`. Paging needs the provider to return the full decoded body up to the byte cap, not 100,000 raw characters. Raise `maxBodyChars`, or apply it after extraction.
- An optional `web-search-searxng` provider plugin.

**Optional MCP pieces.**
- The browser: the existing provider plus hardening config.
- All hosted-API search and scrape tools.
- Reddit.

**Why this split.** Fetch and search are on by default in every preset and run without confirmation, so their safety must be in-process and tested. The browser and third-party APIs are opt-in, heavy, and already well served by MCP.

### 6.3 Safety defaults

| Control | Default | Implementation notes |
|---|---|---|
| Private-network block (SSRF) | **On** (`allowPrivateNetwork: false`) | Before connecting, resolve every address of the host. Refuse if **any** address is loopback, RFC1918, link-local (including 169.254.169.254 and `fd00:ec2::254`), CGNAT 100.64/10, unique-local fc00::/7, multicast, unspecified, documentation or benchmark ranges, or IPv4-mapped/NAT64 forms of these. Pin the checked address with an undici `Agent({connect: {lookup}})` so DNS rebinding cannot swap it. Repeat on every redirect hop (hops are already same-origin only). Reject IP literals in decimal, octal or hex forms by normalising through `URL` and then `net.isIP`. `allowedHosts: string[]` is the escape hatch for local development (for example `localhost:5173`). When a proxy is configured, warn that the proxy resolves names, as mcp-fetch documents. New code `WEB_BLOCKED_URL` (already exists). |
| Fix false claims | Immediately | Correct the base `cordis.patch.yml` comment and `policy.ts:45` now. Update `docs/subsystems/web.md` when the block ships. Flip `fetch-http.spec.ts:404` to expect a block. Record an upgrade-guide entry (a user-visible breaking change per AGENTS.md). |
| robots.txt | **On** for model-initiated fetches (`respectRobotsTxt: true`) | robots-parser, keyed by the product UA token. Cache per origin for 1 h. A robots.txt answering 401, 403 or 5xx means refuse; 404 or other 4xx means allow. Check each hop. When a user pastes the URL in chat, a later version could mark it as user-initiated and skip the check (mcp-fetch's split). For now there is one autonomous path. |
| User-Agent | Keep explicit product UA | Never impersonate a browser. Fix the placeholder `deepseek-harness/0.0.1`: include the real version and an EvenDeeper token. |
| Rate limit | Per host: 1 request/s, burst 3; global: 30/min | Token bucket in the provider. On a 429 or 503, surface `Retry-After` to the model and do not auto-retry beyond one wait of ≤ 10 s. |
| Cache | LRU of 32 entries, 5 min TTL, keyed by final URL | Required so that `start_index` continuations read the same document. Cache only 200 responses without `Cache-Control: no-store`. |
| Size | 5 MB bytes (keep); output ≤ `max_length` per call; whole output ≤ `fetchMaxOutputChars` | Keep the depth-512 guard. Run Readability on linkedom (faster than jsdom, with no script execution). |
| Content trust | Keep the untrusted-content notice and prompt section | Not applicable. |
| Browser | `--isolated --headless` (already), `--image-responses omit` unless the model takes images, `--block-service-workers`, no `--secrets`, no `--extension`/attach unless the profile opts in. `--allowed-origins` exposed as config for local-preview profiles, documented as not a boundary. | Deny `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload` and `browser_drop` with `ctx.tools.restrict({deny})`; the runtime already uses `restrict`. Real SSRF isolation for the browser needs an egress proxy that applies the same netguard (Chromium `--proxy-server` pointing at a loopback proxy owned by the harness). Treat that as phase 2. Bump the pinned 0.0.80 only after re-reading the schemas, because `ref` became `target`. |
| Credentials | Never typed by the agent | No secrets option is passed to Playwright. The system prompt section says the browser must not enter passwords or payment data. Rely on the existing permission layer for `browser_type`/`fill_form` in strict modes. |
| Reddit | No native tool. Documented MCP recipe is read-only. | Recipe: jordanburke's server with `REDDIT_SAFE_MODE=strict`, plus permission rules denying `mcp__reddit__{create_post,reply_to_post,edit_*,delete_*,save_content,unsave_content}`. Tell users the API closes in March 2027 and that it needs their own approved client. |
| MCP import | Explicit user action only | Never auto-load a repository's `.mcp.json`: its `command` runs arbitrary code. Show the servers to the user and require confirmation (as Claude Code does). |

### 6.4 No-key search: SearXNG provider

`web-search-searxng` registers a `WebSearchProvider`. It calls `GET {SEARXNG_URL}/search?q=&format=json&pageno=1&safesearch=1&language=all` and maps `results[].{url,title,content}` to `sources[]`.

**Config:** `baseUrl` (required; there is no public default, because public instances rate-limit and often disable JSON), `timeoutMs`, `safesearch`.

**Network rules:**
- Redirects are rejected, as for credentialed providers.
- The SSRF guard is **not** applied to `baseUrl`, because it is operator-configured and usually loopback. The guard applies only to model-supplied URLs.

**Provider selection:** it competes under the existing selection rule. When both it and DeepSeek are usable, an explicit `searchProvider` setting is required.

### 6.5 MCP import (Claude Code `.mcp.json`)

**Import mapping** into `mcp-manager` `servers`:
- `{"mcpServers": {"<name>": {"command", "args", "env"}}}` maps to `{transport: "stdio", command, args, env}`.
- `{"type": "http", "url", "headers"}` maps to `{transport: "streamable-http", url, headers}`.
- `type: "sse"` is refused with a clear message, because the transport is unsupported.
- Claude Code's `${VAR}` / `${VAR:-default}` expansion maps to `${credential:VAR}` with `expandTemplates: true`. Report any default value instead of silently dropping it.
- Names are validated against `[A-Za-z0-9_-]{1,32}`.

**Surface:** a Settings button plus a CLI subcommand that reads a chosen file, previews the result, and writes through ConfigEditor. This is a single mapping function plus tests; no new transport is needed.

## 7. Test plan

**netguard (unit, no network).** Table-driven cases:
- IPv4 and IPv6 special ranges, including `::ffff:127.0.0.1`, `0.0.0.0`, `[::]`, `100.64.0.1`, `169.254.169.254`, `fd00::1`, and `64:ff9b::7f00:1`.
- Decimal, octal and hex literals: `http://2130706433/`, `http://0x7f.1/`, `http://017700000001/`.
- A hostname resolving to a mixed public and private set must be refused.
- `allowedHosts` exact and port matching.

**web-fetch-http (integration, loopback servers already used in specs).**
1. Loopback is blocked by default: flip spec line 404.
2. Allowed through `allowedHosts`.
3. A DNS-rebinding stub (lookup returns public, then 127.0.0.1) must still connect to the pinned address or refuse.
4. A same-origin redirect to a private path on a public host is re-checked.
5. A robots.txt disallow gives a refusal with a clear message; 403 on robots.txt refuses; 404 allows.
6. The rate limiter delays a 4th request to the same host within 1 s (fake timers).
7. A 429 with `Retry-After` is surfaced.
8. A cache hit avoids a second request; `no-store` is not cached.
9. The byte cap is still enforced.

**tool-web (unit).**
- `start_index`/`max_length` slicing is surrogate-safe (reuse `truncateWithoutSplittingSurrogatePair`).
- The continuation footer names the exact next index.
- `start_index` past the end gives a clear "no more content" result rather than an error.
- `format=main` on an article fixture drops nav and footer; on a non-article it falls back to `full` and says so.
- `raw` returns source text.
- Old calls with `{url}` only produce output equivalent to today, apart from main-content extraction. Decide whether the default is `main` or `full` from a snapshot comparison.
- Regenerate `docs/tool-catalog.md`, `docs/config-catalog.md` and the zh mirrors; `pnpm run test:docs`.

**Replay.**
- `pnpm run test:snapshot`: recorded sessions with `web_fetch {url}` must still replay, because the new arguments are optional.

**SearXNG provider.**
- Mock JSON server: result mapping, redirect rejection, timeout, provider-ambiguity error.

**Browser provider.**
- The child argv contains `--isolated --headless --block-service-workers`, and configured `--allowed-origins` is passed through.
- Denied tools are absent from the agent tool list.
- An e2e test against a loopback fixture: navigate, snapshot, click a ref, then snapshot again. Reuse the preview skill's fixture style.

**MCP import.**
- Fixtures: stdio, http, sse (refused), `${VAR:-x}` (reported), invalid name.
- The import writes nothing without confirmation.

**Pre-push.**
- `pnpm run typecheck && pnpm run lint && pnpm run test`
- `pnpm run test:docs`
- Real-API e2e only for providers that change.

## 8. Open items

- Read the exact `@playwright/mcp` 0.0.80 tool schemas before writing deny lists. The analysis above reflects current upstream main.
- Verify Reddit policy dates on reddit.com by hand.
- Confirm the licences of Protego and linkedom if either is adopted.
- Decide whether `format` defaults to `main` or `full` from a small extraction benchmark of about 20 pages.
