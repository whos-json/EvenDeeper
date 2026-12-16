---
description: "The read-only reddit tool: subreddit listings, posts with comment trees, search and user posts, through OAuth app-only access or Reddit's public JSON."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-reddit

English | [中文](README.zh.md)

## Summary

`dsh-tool-reddit` gives the model one read-only `reddit` tool: list a subreddit (hot, new, top, rising), read a post with its comment tree, expand collapsed "more" comments, search posts globally or in one subreddit, and list a user's public posts. It has no write actions. With a Reddit OAuth app's id and secret in the environment variables named in config, it uses app-only OAuth; otherwise it tries Reddit's public `.json` endpoints and, when Reddit refuses them, returns an error that explains the OAuth setup.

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

The [base composition](../../bundle/base/cordis.patch.yml) mounts the tool. For reliable access, create a "script" app at https://www.reddit.com/prefs/apps, export its id and secret as `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET`, and set `username` to the account that owns the app so the `User-Agent` reads `<platform>:<appId>:<appVersion> (by /u/<username>)`, as Reddit's API rules require.

```yaml
- id: tool-reddit
  name: '@deepseek-ai/dsh-tool-reddit'
  config:
    username: your_reddit_name
```

| Field | Default | Meaning |
|---|---|---|
| `clientIdEnv` / `clientSecretEnv` | `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` | Environment variables holding the OAuth app credentials |
| `platform` / `appId` / `appVersion` | `desktop` / `evendeeper` / package version | `User-Agent` segments |
| `username` | `''` | App owner named in the `User-Agent`; empty omits the `(by /u/…)` part |
| `publicBaseUrl` / `oauthBaseUrl` / `tokenUrl` | Reddit's origins | Endpoints, overridable for tests |
| `timeoutMs` | `20000` | Per-request timeout |
| `cacheTtlMs` | `60000` | Lifetime of a cached response; `0` disables the cache |
| `bodyChars` | `500` | Characters kept of each comment or listing body (a post body keeps four times as many) |
| `maxOutputChars` | `40000` | Cap on one tool result |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-reddit) lists every field. Invalid values fail at load with `RedditError` code `REDDIT_INVALID_CONFIG`.

### Failures and recovery

Failures are `RedditError` with codes such as `REDDIT_BLOCKED` (anonymous 403, 429, redirect or non-JSON answer; the message explains the OAuth setup), `REDDIT_RATE_LIMITED`, `REDDIT_AUTH_FAILED`, `REDDIT_AUTH_REQUIRED` (expanding "more" comments without OAuth), `REDDIT_NOT_FOUND`, `REDDIT_TIMEOUT` and `REDDIT_NETWORK_ERROR`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument validation, the `reddit` tool and its action dispatch |
| [`src/client.ts`](src/client.ts) | `RedditClient` (token, cache, rate-limit state, requests) and the compact text formatters |

The client caches the app-only token until a minute before it expires, adds `raw_json=1`, and keeps a 64-entry response cache. It reads `X-Ratelimit-Remaining` and `X-Ratelimit-Reset` and refuses further requests until the reset once the budget is spent, and blocks after a 429 for its `Retry-After`. Redirects are not followed.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Web package map](../README.md) — the web family this tool sits beside.
- [Reddit Data API wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) — API terms and rate limits.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The generated [`reddit` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-reddit). The package adds no system-prompt section.

#### Token effect

Fixed schema cost per request while the plugin is mounted.

#### KV Cache effect

Prefix-stable while the plugin stays mounted; loading or unloading it may invalidate reuse from the first changed schema token.

### Results

#### What the model sees

Compact text. A listing numbers each post with its title, score, comment count, author, subreddit, time, id and permalink, a trimmed body, and `More results: call again with after=<cursor>` when another page exists. A post shows its body followed by an indented comment tree with `[dN]` depth markers; collapsed replies appear as a "more replies" line that names the ids for `action=more_comments` when OAuth is configured. Failures become `Error: <message>`; argument errors become `Error: invalid arguments: <rule>`.

#### Token effect

Bounded by `bodyChars`, the `limit`, `depth` and `comment_limit` arguments, and `maxOutputChars`; retained results are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


- **Anonymous access is often refused** — Reddit blocks or limits unauthenticated `.json` requests from many networks; expect `REDDIT_BLOCKED` without OAuth credentials.
- **API terms apply** — Reddit's Data API terms govern use, including commercial use and caching; the deployment is responsible for compliance.
- **Read-only by design** — no voting, posting, messaging or user-context OAuth.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
