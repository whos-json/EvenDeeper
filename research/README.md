# How Claude Code Desktop coordinates work

English | [中文](README.zh.md)

**Research brief · 15 December 2026**
Windows · Claude Desktop 19.9903.1 · Claude Code 2.1.345 · DeepSeek Harness 0.3.0-rc.2

The strongest finding is how closely Desktop connects the model's decisions to application state. A model can start a task and update its visible plan together, inspect the effect of an edit in a browser, and propose a next action that Desktop checks against the current workspace. DeepSeek Harness (DSH) already ships many of the same building blocks.

## Where this research went

This brief predates the fork's Claude Code parity work. Current state:

- Every change, its default, files and verification: [docs/CHANGES-FROM-DSH.md](../docs/CHANGES-FROM-DSH.md).
- Behavior UAT: 15 scripted cases in fresh git repositories, same local model for all conditions, 5 runs per case (3 for Claude Code) ([cases](uat/cases.mjs), [runner](uat/run.mjs), [report](uat/report-ab.md)). Pass rate: base 73% (95% Wilson 62–82%), EvenDeeper 92% (84–96%), Claude Code CLI on the same model 93% (82–98%). These runs predate read-before-edit, permission rules, thrash detection, the compaction manifest, the planning nudge, the persona additions, the tool-surface changes and the 32,000-token output default. A rerun is pending.
- Request-level comparison with Claude Code on the same tasks: [forensics/request-audit.md](forensics/request-audit.md). Long-project comparison and harness factors: [forensics/claude-vs-dsh.md](forensics/claude-vs-dsh.md).
- Harness-layer audit with the top 8 gaps: [HARNESS-LAYERS.md](HARNESS-LAYERS.md).
- Hard benchmark suite, 18 cases with verifiers checked against correct and wrong solutions, not yet scored: [uat/hard-cases.mjs](uat/hard-cases.mjs).
- Web toolkit research, including the finding that the local `web_fetch` lacks SSRF protection (fix in progress): [web-toolkit/RESEARCH.md](web-toolkit/RESEARCH.md).
- Ideas to A/B test before they ship: [HERMES.md](HERMES.md) (Hermes Agent long-run mechanisms) and [PAPERS.md](PAPERS.md) (nine harness papers).
- Where every borrowed idea came from (Claude Code, Codex and ChatGPT, Hermes Agent, papers, MCP servers): [INFLUENCES.md](INFLUENCES.md).
- [Evidence ledger](LEDGER.md) · [capability study](CAPABILITIES.md) · [settings parity](SETTINGS-PARITY.md)

## Follow one request through the system

Suppose the user asks to fix a settings dialog that stays open after saving.

1. **Start the session.** Desktop launches a separate Claude Code process. The packaged launcher uses bidirectional JSON streams for messages and control requests. The session can receive additional instructions, available tools, permission callbacks and hooks. [SDK client source](https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/client.py)
2. **Plan and investigate together.** Desktop instructs the model to pair its initial plan with its first work call for edits and multi-command tasks. It can display “Trace the save handler” while the runtime searches the project. The plan handler validates step references and explains ineffective updates.
3. **Keep the working context focused.** The agent can retrieve specific files, discover tools on demand and delegate a separate investigation. A subagent can return a finding about the save API while its search history stays outside the parent conversation. [Context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [Subagents](https://code.claude.com/docs/en/sub-agents)
4. **Observe the result.** After editing the handler, the agent can open the running app, save a setting, check that the dialog closes, and reload to confirm persistence. Each observation can change the next action. [Desktop previews](https://code.claude.com/docs/en/desktop#preview-your-app)
5. **Close the turn.** Desktop asks for a structured recap on qualifying turns. Its handler can reject an unavailable suggestion, such as offering a commit when it sees no new edits. A configured Stop hook can separately require more work. The recap alone cannot establish that the save succeeded. [Hooks](https://code.claude.com/docs/en/hooks)

## What the local traces showed

The sample covered the 20 most recently modified top-level Claude Code transcript files at inspection time. Tool calls were deduplicated by ID. The counts measure recorded activity. They do not establish task success or a speed advantage over DSH.

| Observation | Why it matters |
|---|---|
| 277 of 345 messages containing a plan update also contained another tool call | About 80% paired progress reporting with another operation. One message contained two plan calls. |
| 370 Agent calls, 193 explicitly requesting background execution | Delegation was frequently asynchronous. |
| 49 Workflow calls across six files, 10 with a prior run ID | The sample includes requests to resume earlier orchestration. |
| 594 browser computer calls | The agent had a route to interact with rendered pages. The count includes general browser activity. |
| 17 compaction boundaries and 155 edited-file update records | Session history records context reduction and changes to previously edited files. |

The local settings registered 16 hook event types. Their presence does not establish that tests were enforced. The package inspection and saved traces also leave server-side routing and hidden evaluation behavior unresolved.

## The deeper mechanism — executable workflows

Claude Code can generate a JavaScript program to coordinate agents. For a large migration, the program can distribute independent reviews, collect schema-validated results, group findings, and pass them to an implementation step. On relaunch, eligible completed calls can reuse saved results. The coordinating conversation can stay focused on decisions and exceptions. [Dynamic workflows and replay](https://code.claude.com/docs/en/workflows)

In the sample, 33 calls supplied inline scripts and 16 referenced script files. Of all 49 calls, 45 returned without a tool error flag. A successful orchestration call still needs an independent check of the resulting software.

## What transfers to DeepSeek Harness

| Capability | Claude Code Desktop | DSH |
|---|---|---|
| Planning | Full plan plus incremental transitions | The documented todo_write tool replaces the checklist |
| Orchestration | JavaScript, parallel agents, schemas and replay | Installed workflow packages support scripted coordination upstream. Active exposure and replay parity remain unverified |
| Context | Deferred tools, project memory, compaction and isolated investigations | Session log, prompt assembly, plugins and compaction |
| Verification | Integrated browser, shell and configurable hooks | Shell and computer-use capabilities. Local completion checks remain unverified |

The installed DSH archive contained dsh-agent-loop, dsh-tool-todo, dsh-workflow and dsh-tool-workflow. Published upstream behavior may differ from this release. [DSH core](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/core.md) · [Tool catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-catalog.md) · [Workflow engine](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/README.md) · [Computer use](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/computer-use.md)

## How to test the difference

Start with the same bug, clean checkout and acceptance test. Hold the model and endpoint fixed where both clients support them. Record time to the first useful finding, redundant calls, human interventions, context growth and time to a verified fix. Repeat with fresh sessions. If the model changes, the comparison measures the whole setup.

For DSH, first check which tools the active preset exposes. Then test one change at a time, starting with an executable completion check, followed by selective context retrieval and independent review. Anthropic studied separate planner, generator and evaluator roles in a research harness. The local evidence does not show that ordinary Desktop turns always use those roles. [Long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) · [Evaluator research](https://www.anthropic.com/research/harness-design-long-running-apps) · [Agent evaluations](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)

### Local evidence locations

- Claude Desktop package under WindowsApps, version 19.9903.1.0, app/resources/app.asar. The inspected chunks ending in j5PhFnt_, bu6NnN-3 and DEXKeE-h cover launch options, turn instructions and plan handling respectively.
- Claude launch log at %LOCALAPPDATA%/Claude/logs/main.log and session metadata under %USERPROFILE%/.claude/projects.
- DSH package at %LOCALAPPDATA%/Programs/DeepSeek Harness/resources/app.asar.

This brief contains aggregate observations. Original transcripts and app packages remain in their local directories.
