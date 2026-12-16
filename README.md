<img src="packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="96">

# EvenDeeper

**why is it that every time i build something with Claude Code, it feels like it actually finishes the job?**

i kept running into this with DeepSeek Harness. i'd ask it to build something, it'd make a few changes, then i'd be back typing “keep going”. sometimes i'd open the app and find a bug i felt it could've caught just by clicking through what it built.

so i forked [the harness](https://github.com/deepseek-ai/deepseek-harness/tree/5cbf6b8d614020bb10f4c1343b0f26c61a40767f). i wanted to see how much of that gap i could close **without switching the model**. that's EvenDeeper.

![EvenDeeper running locally](research/evidence/workspace.png)

[what i found](#what-i-found) · [what i changed](#what-i-changed) · [benchmarks](#benchmarks) · [run it](#run-it) · [change log](CHANGELOG.md)

## what i found

my first theory was that Claude just loops until everything is done. turns out that's too simple. [Claude Code describes a loop](https://code.claude.com/docs/en/how-claude-code-works) where it gathers context, acts and checks the result. the interesting bit for me was **what evidence it has when it decides to stop**.

take a settings page. i ask it to fix Save. it edits the handler, the build passes and the dialog closes. looks done, right? refresh the page. if my setting is gone, the bug is still there.

that's the kind of thing i wanted to test. i went through the [desktop research](research/README.md), used [REA](https://github.com/morluto/rea) to inspect three selected JavaScript bundles, and traced the request, tool and stopping paths in the harness.

the original notes covered 20 recent Claude Code transcript files. these are the counts from those notes, with tool calls deduplicated by ID. i haven't independently recounted the private transcripts.

| what i was curious about | what showed up |
| --- | --- |
| is it doing anything while it updates the plan? | 277 of 345 plan-update messages also had another tool call. about 80%. |
| how often does it ask for background agents? | 193 of 370 agent calls explicitly requested background execution. |
| does it pick up previous workflows? | 10 of 49 workflow calls included a previous run ID. |
| how much does it use the browser? | 594 browser computer calls. that includes general browsing. |

the first row changed how i thought about planning. if the next step is “find out why Save is broken”, why spend a whole response telling me that when you could also be reading the handler?

none of those counts tell me who writes better code. the [source inventory](research/inventory/coverage.csv) is also an automated scan of 3,112,133 lines. i focused the manual review on the parts below. [research methods and evidence](research/LEDGER.md)

## what i changed

| the bit that bothered me | what i built |
| --- | --- |
| having to type “continue” | the [todo plugin](packages/todo/tool-todo/src/index.ts) checks for unfinished items when the agent tries to stop. it asks the agent to keep working in the same turn. if the count stops shrinking, it asks for a blocker report on attempt four and stops the retry on five. |
| explaining the project again | [coding presets](packages/bundle/web-app/presets/standard.patch.yml) pick up local notes from `EVENDEEPER.local.md`. i can keep build commands and project preferences there. the file is gitignored and its contents can reach the model. |
| getting a passing build with a broken page | the [preview checker](packages/preset/agent-preset/skills/evendeeper-preview/) can click, fill, reload and assert the resulting value. it saves screenshots and checks for overflow at two widths. |
| an agent taking over my PC while i'm using it | browser checks launch their own headless Chrome with fresh storage. the [Windows provider](packages/computer-use/cua-windows/) has a background-only setting that skips native desktop control. |
| repeated requests changing for no obvious reason | [tool declarations](packages/llm/llm/src/stable-tools.ts) are sorted by name. conversation history stays in order. the [Messages adapter](packages/llm/llm-pi-ai/src/cache-options.ts) defaults to short cache retention on Anthropic and respects explicit overrides. |
| the interface | i changed the welcome screen, sidebar, composer and settings. i added controls for code wrapping, elapsed time, motion and completion sounds. and yes, i made the anglerfish less scary. |

there's a catch with the loop. if the model forgets to add a task or marks it done too early, the checklist can't catch that. cancellation, approvals and runtime limits still apply.

[Claude Desktop](https://code.claude.com/docs/en/desktop) documents automatic preview verification and background native control on supported Macs. EvenDeeper's coding presets ask the agent to run the preview skill. the agent still has to invoke it. automatic checks respect `"autoVerify": false` in `.claude/launch.json`. an explicit preview request can still run. Windows desktop automation and browser testing are separate here. i haven't reached 1:1 parity.

## benchmarks

### does tool order actually change the request?

i took six fake tools and tried all 720 ways they could register. i serialized the declarations in the order they arrived, then put the same input through EvenDeeper's actual sorting function.

| experiment | distinct serialized tool lists |
| --- | ---: |
| keep registration order | 720 |
| sort by tool name | 1 |
| repeat with one description changed, counting both versions | 2 |

so the order is stable and a real edit still changes the request. this only measures the tool list. i haven't measured a provider cache hit rate, latency improvement or dollar savings.

```sh
node research/benchmarks/tool-order.mjs
```

[benchmark source](research/benchmarks/tool-order.mjs) · [recorded result](research/evidence/tool-order.json)

### would the browser catch a broken page?

i used a tiny local form. type “Ada”, hit Save, refresh, check the value. then i deliberately broke the layout and tried ending the test without checking anything.

| scenario | 390 px | 1440 px |
| --- | --- | --- |
| [save and reload](research/evidence/save/report.json) | passed | passed |
| [add a 900 px wide element](research/evidence/overflow/report.json) | caught overflow | passed |
| [remove the final assertion](research/evidence/missing-assertion/report.json) | rejected | rejected |

the middle row is my favorite. if i'd only checked it on my desktop, i'd have missed the bug.

### can i move it to another PC?

i put the Windows x64 build in a zip, extracted it into a fresh folder and started the desktop host with a temporary profile. i took the development tools off its search path. it reached ready and shut down cleanly. [here's the exact check](tools/portable/smoke.mjs). i still need to try the full app on a second machine. the zip is a local preview, and this repo ships the [build instructions](tools/portable/README.md).

### what else passed?

| recorded local checks | result |
| --- | --- |
| [model adapters, request ordering and goals](research/evidence/evtest2.txt) | 196 passed |
| [task tracking and stopping](research/evidence/evtodo.txt) | 51 passed, including scripted early-stop and stalled runs |
| [browser checks](research/evidence/preview-tests.txt) | 3 passed, covering persistence, layout, isolation and the project opt-out |
| [sidebar](research/evidence/evbrand2.txt) | 7 passed |
| [project instructions](research/evidence/memory.txt) | 204 passed, 1 skipped, 3 failed when Windows denied symlink creation. the [focused project note test](research/evidence/memory-targeted.txt) passed. |

**the comparison i still owe you** is the same model, same budget, same ten tasks on the original harness and EvenDeeper. three runs per task per version, fresh workspaces, randomized order. grade the output with held-out tests and blind UI review. count how often it says “done” while a test still fails, how often i have to step in, and time and cost per passing task. [full experiment plan and papers](research/PROJECT.md)

## run it

this is a development preview. i tested on Windows x64 with Node 24.22.3, pnpm 11.28.5 and the .NET 10 SDK. see [native prerequisites](docs/development.md) before building.

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

configure your own provider credentials and start a fresh Standard session. [EvenDeeper.cmd](EvenDeeper.cmd) reopens a prepared Windows checkout. for a second PC see the [portable preview instructions](tools/portable/README.md). there's no signed installer yet.

to keep the built-in Windows desktop controller off, set `EVENDEEPER_BACKGROUND_ONLY=1` before launch. shell commands and third-party plugins can still affect your desktop. use disposable test data. the browser checks need Chrome.

```sh
node --test packages/preset/agent-preset/skills/evendeeper-preview/test.mjs
node tools/dashboard/server.mjs
```

open the [local dashboard](http://127.0.0.1:4387) and run `node tools/dashboard/check.mjs` in a second terminal to refresh the checks.

## where everything lives

| folder | what's in it |
| --- | --- |
| [apps](apps/) | desktop, web and CLI entry points |
| [packages](packages/) | agent loop, tools, model adapters, presets and UI |
| [research](research/) | field notes, [experiment plan](research/PROJECT.md), [benchmarks](research/benchmarks/), [evidence](research/evidence/) and [inventory](research/inventory/) |
| [tools](tools/) | [dashboard](tools/dashboard/) and [Windows packaging](tools/portable/) |
| [docs](docs/) | architecture and contributor guides inherited from upstream |

EvenDeeper is an independent research fork. original package identifiers, provider references, license and historical fixtures remain where needed. [MIT license](LICENSE) · [third-party notices](THIRD_PARTY_NOTICES.md)
