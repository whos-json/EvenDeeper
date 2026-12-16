# Why a build can feel finished

[Back to the research brief](README.md)

The most useful distinction is between choosing a good first design and catching defects before handoff. The installed packages reveal more about the second. They cannot tell us which model would choose better typography, architecture or defaults on the first attempt.

## What happens after an edit

Claude Desktop ships a conditional preview workflow. For previewable edits it directs the agent to run the app, inspect relevant errors and page structure, check computed styles, exercise controls and confirm the resulting state. Layout and theme changes call for checking other sizes or themes. If a check fails, the agent is told to edit the source and repeat the checks. The requested evidence depends on the change, ranging from a screenshot to network activity or server logs.

That distinction matters for something as small as a Save button. A screenshot can show that the button fits on a phone. Clicking it can expose a missing handler. A successful request followed by a reload can establish that the change persisted. The reload in this example is a proposed task-specific test.

DeepSeek Harness also ships explicit verification instructions. Its goal-round driver asks for current workspace evidence, checks against the whole objective and another round if work remains. In that particular instruction, the model chooses what counts as evidence. Other presets or skills may add more guidance. Neither package establishes what ran in a particular session.

## A paired experiment

Give both apps the same starting commit and task. Record the first runnable output and final result separately. Repeat in fresh sessions with comparable budgets. Score screenshots blind for hierarchy and spacing, then check mobile overflow, keyboard use, save and reload, and error recovery. Record what each agent tried and what it fixed.

Repeat in DeepSeek with this addition alone.

> Before editing, name the user-visible outcomes. After editing, run the app and exercise the main flow and one failure case. Inspect the resulting state and relevant errors. For layout changes, inspect phone and desktop widths. Fix defects in source and repeat failed checks. Report what you observed and what remains untested.

Improvement within DeepSeek would support a contribution from verification guidance. A difference already present in first drafts points toward earlier choices. Separating model effects from app effects requires holding one of them fixed.

## Local evidence

- Claude Desktop 19.9903.1.0, app.asar SHA-256 85c7ed7770a4ccd6fe24ce6f4daffc78106717f267ad9fd986f5862fa4162201. REA 6.7.0 selected .vite/build/index.chunk-{bu6NnN-3,DEXKeE-h,j5PhFnt_}.js. The first contains instructions to finish outstanding verification or disclose the gap. REA reported an integrity mismatch on the separate unpacked native binding. Analysis continued with the discrepancy recorded. Its cause is unknown.
- Additional direct archive inspection located the preview workflow in .vite/build/index.chunk-DRJN93pS.js around character 731786 and the tool descriptions in index.chunk-D-qJI-je.js.
- DeepSeek Harness app.asar, under dsh/node_modules/@deepseek-ai/, see dsh-goal-round-driver/lib/index.js and dsh-web-app/presets/standard.patch.yml. The latter lists goal tools. Active session configuration was not checked.
