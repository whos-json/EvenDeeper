# uat runner

English | [中文](README.zh.md)

`run.mjs` runs each case in a fresh git workspace under `C:/ed-uat`, captures the events, final text and token usage, then runs the case's hidden verify. every condition talks to the same local basalt model (`qwen4-abliterated-nvfp4`, 196,608-token window) so the harness is the only thing that changes.

```
BASALT_API_KEY=local node research/uat/run.mjs --condition <name> --only bugfix,search --reps 1 --jobs 1 --out <file>
```

## conditions

| condition | what runs | how it's driven |
| --- | --- | --- |
| `base`, `evendeeper`, `claude-mode*`, `papers`, ... | evendeeper headless with the overlays in `run.mjs` | `dsh headless --json` |
| `--repo <checkout>` | the original deepseek harness | same, from that checkout |
| `dsh-app` | the installed deepseek harness desktop app (0.3.0-rc.2) | its bundled cli, `DeepSeek Harness.exe --expose-internals <app.asar>/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js headless --json` with `ELECTRON_RUN_AS_NODE=1`, same as the app's `dsh.cmd` (`UAT_DSH_APP_EXE` overrides the exe) |
| `claude-code` | claude code cli | `claude -p --output-format stream-json --dangerously-skip-permissions`, `ANTHROPIC_BASE_URL` pointed at basalt |
| `opencode` | opencode cli | `opencode run --format json --auto --title uat "<prompt>"`, a custom `@ai-sdk/openai-compatible` provider in `opencode.json` (`OPENCODE_CONFIG`), `permission: allow` |
| `hermes` | hermes agent cli | `hermes -z "<prompt>" --yolo --usage-file <home>/usage.json`, `model.provider: custom` in `$HERMES_HOME/config.yaml` |
| `codex` | codex cli | `node codex.js exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -C <cwd> "<prompt>"`, a `[model_providers.basalt]` entry in `$CODEX_HOME/config.toml` |

| `aider` | aider 0.86.2 | `aider --model openai/<model> --openai-api-base <basalt> --yes-always --no-auto-commits --no-gitignore --message "<prompt>"`, plus a model settings file (`diff` edits, repo map on) and a model metadata file (196,608 window) in the home |

aider's pinned numpy needs python 3.12 or older, so it lives in its own venv at `C:/ed-competitors/aider/venv`, made with python 3.12 from winget (`UAT_AIDER_EXE` overrides the path).

## isolation

each opencode, hermes, codex or aider run gets a wiped home at `C:/ed-uat/<condition>-home-<worker>`. `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, the four `XDG_*` dirs, `GIT_CONFIG_GLOBAL` and the tool's own home (`OPENCODE_CONFIG`, `HERMES_HOME`, `CODEX_HOME`) all point inside it, so the user's real config, sessions, memory and logins are never read or written. provider keys (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `OPENAI_*` and friends) and `CLAUDE*`/`ANTHROPIC*` vars are dropped; the only key left is `BASALT_API_KEY=local`. stdin is closed, because opencode and codex otherwise wait to read a prompt from it. `PWD` is set to the workspace too: opencode takes its project folder from `PWD`, and the inherited one pointed at this repo, so the first smoke run went looking for the files in the wrong place.

nothing should leave the pc:

- opencode runs with `OPENCODE_DISABLE_MODELS_FETCH`, `_AUTOUPDATE`, `_LSP_DOWNLOAD`, `_DEFAULT_PLUGINS`, `_CLAUDE_CODE` and `_EXTERNAL_SKILLS`. it still npm-installs `@opencode-ai/plugin` into every new config dir, so `npm_config_registry` points at a dead loopback port and that install fails quietly. no plugins are used anyway.
- on a fresh home, opencode downloads ripgrep from github unless `rg.exe` is on `PATH`. every competitor run puts `C:/ed-uat/bin` first on `PATH`, so drop an `rg.exe` there.
- hermes gets `updates.check: false`, `auth.adopt_external_logins: false`, `lsp.enabled: false`, `security.allow_lazy_installs: false` and `HERMES_DISABLE_LAZY_INSTALLS=1`. without them its first run fetches the plugin catalog, installs four default plugins and npm-installs an lsp server. `-z` also leaves a gateway process running. the runner kills it by `gateway.pid` after each run.
- codex gets `check_for_update_on_startup = false`, and analytics and feedback are off.
- aider gets `--no-check-update`, `--analytics-disable` and `LITELLM_LOCAL_MODEL_COST_MAP=True` (litellm otherwise fetches its cost map from github). `HTTP(S)_PROXY` points at a dead loopback port with `NO_PROXY=127.0.0.1,localhost`, so anything else it tries fails. a tcp poll of the aider processes during the smoke run saw only loopback connections: basalt on `127.0.0.1:8080` and python's own local socket pairs. its chat, input and llm histories go to the home. its repo-map tag cache (`.aider.tags.cache.v4`) still lands in the workspace, so the runner adds `.aider*` to `.git/info/exclude` and it stays out of the git status the verifiers read.

to check where requests go, set `UAT_OPENAI_BASE_URL` to a [capture-proxy.mjs](capture-proxy.mjs) port. it records every request body without credentials.

## fairness

- same model, same window, same per-case timeout (`--timeout`, or the case's own `timeoutMs`), `--jobs 1` for smoke runs.
- thinking stays at each harness's default. opencode and codex send no effort, so basalt uses the model default. hermes sends `reasoning_effort: medium`, its own default. evendeeper uses its own setting.
- output cap: opencode's is set to 32,000 like evendeeper's default. hermes and codex don't expose one for custom providers.
- each harness reads its own instruction file. `EVENDEEPER` in case files becomes `AGENTS` for opencode, hermes, codex, aider and upstream dsh, and `CLAUDE` for claude code.
- hermes asks a human before it writes `AGENTS.md`, even under `--yolo`. nobody is there to answer, so `protected_instruction_files` is off. claude code can write `CLAUDE.md` with skip-permissions.
- hermes runs without its post-write lsp diagnostics, since turning them on needs a download. opencode's lsps are off by default too.
- every run starts from an empty home, so no harness carries memory or skills from one case to the next.
- codex only talks the responses api to custom providers (`wire_api = "chat"` was removed), so it goes through basalt's `/v1/responses`. it also warns that it has no metadata for the model and falls back to generic defaults.
- aider is the odd one out: it's a pair-programmer and not a tool-calling agent. it sees the repo map (file names plus tagged functions and classes) and asks for files, and `--yes-always` adds them. it has no search tool. it does suggest shell commands, but even `--yes-always` answers no to running them, so it never runs tests or greps. any case that needs a command or a content search is out of its reach. git stays on, because the repo map needs it and the verifiers read git status, but it never commits. it has no instruction file of its own, so an `AGENTS.md` in the case gets loaded with `--read`, which is the setup its docs give. unknown models get whole-file edits and no repo map by default, so the settings file gives it `diff` edits and a repo map, like the models aider knows.
- system prompt and tool sizes differ a lot. measured from the first request: opencode ~9.7k chars of system prompt plus 10 tools (~21k chars), hermes ~14.8k plus 19 tools (~33k), codex ~18.8k plus 8 tools (~18k).

## what gets recorded

tool calls, final text and tokens get rewritten into the headless event shape that `summarize()` reads. tool names are mapped where a verifier checks them, e.g. shell to `bash` and todo tools to `todo_write`.

- opencode: `tool_use`, `text` and `step_finish` json events.
- codex: `item.completed` and `turn.completed`. cached tokens are split out of `input_tokens`.
- aider: stdout `Applied edit to <file>` becomes `edit`, `Added <file> to the chat` becomes `read`, and each `Tokens: … sent, … received` line is one step. the final text is the model's reply after the last user turn in the chat history file, with its thinking cut off.
- hermes: `-z` prints only the final text. tokens come from the usage file. tool calls come from `hermes sessions export` of that session.

if a harness gives nothing parseable, the final stdout text is used and tokens stay null. the version of each harness goes in the report as `harnessVersion`.
