# where every idea came from

EvenDeeper is mostly borrowed. this page credits each source, says what i took from it, and says where that lives now. "on" means it ships enabled. "switch" means it's built but off until it wins an A/B on the hard and complex suites.

## Claude Code (the CLI and the desktop app)

the main reference. most of it came from reading its request bytes through a recording proxy ([request audit](forensics/request-audit.md)) and copying its settings ([settings parity](SETTINGS-PARITY.md)).

| idea | what EvenDeeper does with it | where | status |
| --- | --- | --- | --- |
| CLAUDE.md / CLAUDE.local.md / `/memory` | EVENDEEPER.md and EVENDEEPER.local.md, "remember this" saves to the local file | agent-instructions, presets | on |
| TodoWrite and "keep going until the list is done" | checklist nudge before the first model call, continuation until the list is done | tool-todo | on |
| Edit/Write read-before-edit rule and edit result wording | edits refuse files that weren't read, the result says the file state is current | file tools | on |
| Grep tool | `output_mode`, `-i/-A/-B/-C`, `multiline`, `type`, `head_limit`, `offset` | tool-grep | on |
| Git Bash on Windows | shell finder for Git Bash, PowerShell guidance | bash-local | built, not enabled in bundles yet |
| settings layers and folder trust | project settings files, trust lives in user settings only, project hooks and allow rules need trust | tool-permission-rules, hooks-claude-code | on |
| permissions (allow/ask/deny rules) | same rule syntax, default ask rules, git and `rm -r` normalisation | tool-permission-rules | on |
| hooks | Claude Code hook config is read and run | hooks-claude-code | on |
| `.mcp.json` and `enabledMcpjsonServers` | project MCP servers load once approved in user settings | mcp-manager | on |
| plan mode | plan-first preset | presets | on |
| subagent turn limit, `claude -p --max-turns` | 15-step subagent budget with a done/left/found report, headless `--max-steps`, `--max-tokens-total`, `--timeout` | tool-subagent, headless | on |
| Agent tool with explore/plan/general types and `.claude/agents/*.md` | typed `agent` tool, read-only explore and plan enforced, custom agents loaded with their frontmatter | claude-mode | Claude mode preset |
| restoring recent files after compaction | compaction re-attaches recently read files | compaction | on |
| system prompt habits (concise, lead with the answer, `file_path:line`, say what's verified) | reply-style line in the standard, ptc and claude presets | presets | on |
| desktop app task card and wording | task list card, "Auto-accept in workspace" and the rest of the UI copy in 8 locales | client UI | on |
| 32k output cap | `max_completion_tokens` default 32,000, down from 128,000 | llm-pi-ai | on |
| Claude in Chrome and the desktop app's built-in browser | `browser_*` tools on an isolated Chrome profile (or your own Chrome over CDP), ask before each new site, pay/buy/send/delete clicks and downloads, refuse password and card fields, page text marked untrusted, steps collapse into "Clicked, waited, captured page in 3 steps" with inline screenshots | browser-tools, ui-chat, ui-tool | on in web and desktop, opt-in headless |
| Claude orange and the asterisk spinner | `--ed-accent` tokens (#b75a39 light, #d97757 dark, all text pairs AA) on the running status, send and New session buttons, focus rings, the selected session, markdown links and in-progress todos; the running whale became an animated `·✢✳✶✻✽` glyph, static under reduced motion. indigo stays on the other controls | ui-theme, ui-chat, ui-conversation, ui-sidebar, ui-workspace, ui-primitives, ui-tool | on |

## Codex and ChatGPT

| idea | what EvenDeeper does with it | where | status |
| --- | --- | --- | --- |
| fan-out web research: many queries at once, many sites read in parallel | `web_research`: 3–6 queries across every configured provider, ~12 pages read in parallel, deduped with a per-site cap | tool-web | being built |
| concise, cited research answers | only the passages that match the question come back (BM25, ~8k chars), numbered [n] sources, guidance to lead with the answer | tool-web | being built |
| "Searching N websites" row with site chips | header plus favicon chips and a "+N more" chip | client UI | being built |

## Hermes Agent

reverse-engineered from its source and docs ([notes](HERMES.md)).

| idea | what EvenDeeper does with it | where | status |
| --- | --- | --- | --- |
| ContextCompressor keeps the task across compaction | compaction carries the original request, open todos and goal | compaction-basic | switch |
| structured, iteratively updated summary | 9-heading summary that updates the previous one | compaction-basic | switch |
| stub old tool results before summarising | big old results spill to disk as a one-line stub, duplicates become back-references | tool-result-pruner | switch |
| verify on stop | part of the stop gate | tool-todo | switch |

## Zed

read from its docs and behaviour, reimplemented from my own notes because Zed is GPL ([design and as-built notes](zed-follow/DESIGN.md)).

| idea | what EvenDeeper does with it | where | status |
| --- | --- | --- | --- |
| "follow the agent" crosshair toggle: the editor opens what the agent reads or edits, scrolls there and shows edits as they stream; stops when you scroll, click or type | crosshair button in the session header, `Primary+Alt+L`, off by default and sticky per session. a side pane shows the file with the streaming write, edit or apply_patch as an inline diff and an orange caret, moves to each new file, and stops following on scroll, click or a key, with "resume following" in its header. no external editor yet | ui-follow-agent | on |

## papers

full notes in [PAPERS.md](PAPERS.md).

| paper | idea | where | status |
| --- | --- | --- | --- |
| GVS5H, [2608.26480](https://arxiv.org/abs/2608.26480) | manager + fresh-context workers talking through plan/notes ledger files, no-progress guard, round budget, verifier overrides "done", finaliser, optional brainstorm | claude-mode | switches |
| Self-Harness, [2606.09498](https://arxiv.org/html/2606.09498v1) | recovery rules (don't rerun the exact failed command, go back to the missing file), stall detector. also the reason subagents aren't on by default | repeat-tool-reminder | switches |
| Harnesses that improve themselves, [2611.22299](https://arxiv.org/html/2611.22299v1) | stop gate (non-empty change, files parse, last check passed), head-tail compaction | tool-todo, compaction | switch |
| AHE, [2604.25850](https://arxiv.org/abs/2604.25850) | finish hook, one check per stop (stacked checks cost points), proof that prompt-only edits can make things worse | tool-todo | switch |
| Prompts to contracts, [2607.08028](https://arxiv.org/abs/2607.08028) | rules go in code gates, not the prompt | design rule across all of the above | — |
| Scaffold Effect, [2607.22585](https://arxiv.org/abs/2607.22585) | measure tokens per solved task and no-action turns, not just pass rate | research/uat/report.mjs | in progress |
| AutoSaddler, [2608.23041](https://arxiv.org/abs/2608.23041) | gate every harness change on a held-out set | how the A/B runs are set up | — |
| Harness Engineering source study, [2609.00006](https://arxiv.org/abs/2609.00006) | cross-check of patterns in Claude Code, Codex, Hermes, OpenHands and Aider | design reference | — |
| Deterministic execution constraints, [2608.26197](https://arxiv.org/abs/2608.26197) | validated plan before tools run | considered, not built (toy pipelines only) | — |

## MCP servers (read, not run)

| server | idea | where | status |
| --- | --- | --- | --- |
| reference fetch server | `start_index` / `max_length` paging, main-content extraction, robots.txt, private-network blocking | web-fetch-http, tool-web | on |
| Brave and Tavily search servers | keyless-to-DeepSeek search providers | web-search-open | on when a key or SearXNG is configured |
| Reddit servers | read-only Reddit tool | tool-reddit | on |
| Playwright MCP | hardened browser with dangerous tools filtered out | browser-use-playwright-mcp | opt-in |

## my own sessions

| source | idea | where |
| --- | --- | --- |
| forensics over 385 old DSH sessions vs Claude Code on the same project ([forensics](forensics/)) | PYTHONUTF8, PowerShell quoting guidance, outage retries (62 refused-connection retries found), image gating, consent fail-fast for computer use, wrong-user path hints | many packages, see the README's section 4 |
| my rule set for small models: split tasks, keep the main session lean, do the work in throwaway contexts | Claude mode's coordinate route and its evidence guard | claude-mode |
