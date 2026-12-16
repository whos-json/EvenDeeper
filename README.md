<img src="evendeeper.png" alt="EvenDeeper anglerfish" width="112">

# EvenDeeper

A desktop coding assistant for working through a project, checking changes in a browser and keeping track of unfinished work.

**Development preview** · Windows x64 is the current test target. This repository contains source code. The portable build is experimental. There is no signed installer yet.

![EvenDeeper workspace with a project selector, conversation input and session sidebar](research/evidence/workspace.png)

## What you can try

- **Continue a task.** Start a fresh Standard coding session and ask for a checklist. When the agent tries to finish with open items, the harness prompts it to continue. Repeated stalls trigger a request to explain the blocker. Cancellation and approval requirements still apply.
- **Verify a change.** Ask the agent to test a local form, reload it and check the saved value. The [preview skill](packages/preset/agent-preset/skills/evendeeper-preview/SKILL.md) records screenshots at 390 and 1440 pixels and reports failed assertions and overflow.
- **Keep project notes.** Put build commands and conventions in `EVENDEEPER.local.md` at the project root. This file is ignored by Git. Its contents can enter model context, so keep secrets out.
- **Choose your interface.** In General settings, adjust code wrapping, elapsed time, motion and completion sounds. Preferences stay on the device.

## Run from source

Install Git, Node 24.22.3 and pnpm 11.28.5. On Windows the native animator build needs a compiler with C# 14 support. We used the .NET 10 SDK. See the [development guide](docs/development.md) for the native toolchain and platform setup.

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

Choose a provider and configure your own credentials. Hosted models need network access. After the first successful development launch on Windows, [EvenDeeper.cmd](EvenDeeper.cmd) reopens that checkout. For another PC, see the [portable preview instructions](portable/README.md).

## Work in the background

Set `EVENDEEPER_BACKGROUND_ONLY=1` before launch to disable the built-in Windows desktop control provider. The browser checker launches a separate headless Chrome instance. Install Chrome on the machine running preview checks. Shell commands, external plugins and other desktop automation remain independent. Use disposable test data.

```sh
node --test packages/preset/agent-preset/skills/evendeeper-preview/test.mjs
node dashboard/server.mjs
```

Open the [local dashboard](http://127.0.0.1:4387) and run `node dashboard/check.mjs` in another terminal to refresh the checks. [Dashboard details](dashboard/README.md)

## Research and history

The [project plan](PROJECT.md) asks how much a coding assistant improves when the model stays the same and the surrounding software changes. The [research ledger](research/LEDGER.md) separates observations from experiments. See the [change log](CHANGELOG.md), [comparison](research/quality-gap.md) and [source inventory](research/coverage.csv).

EvenDeeper is an independent fork of [DeepSeek Harness at 5cbf6b8](https://github.com/deepseek-ai/deepseek-harness/tree/5cbf6b8d614020bb10f4c1343b0f26c61a40767f). Existing package names, provider endpoints and configuration identifiers remain for compatibility. Claude Code is a research reference. Feature parity and equivalent model quality have not been established.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
