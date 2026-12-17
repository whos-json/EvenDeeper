# effort chip

an effort chip now sits next to the model picker in the evendeeper desktop composer. quick report on why and what.

## what was wrong

- reasoning effort existed only as a drill-in pane inside the model menu — you had to open the model picker, then hunt for it
- worse, the pane was hidden whenever a model had no reasoning metadata, which is every hand-declared model, including basalt/qwen4
- so for the models most of us actually run, there was no effort control at all

## what changed

- an always-visible chip beside the model trigger now opens straight into the effort list and returns focus to itself when done
- the chip is disabled with a "this model provides no reasoning effort levels" tooltip, but only when the model genuinely offers no effort
- a hand-declared openai-completions qwen model with no catalog entry and no reasoningEfforts now defaults to off=none, low, medium, high, xhigh — and runs at high when nothing names an effort, so it keeps thinking instead of silently sending none
- the xhigh label stays "Xhigh"

## proof

- unit test in `packages/llm/llm-pi-ai/tests/adapter.spec.ts` sends xhigh, none and high through the adapter and checks the wire field
- real request via a logging proxy to basalt at 127.0.0.1:8080: with no effort set the proxy logged `reasoning_effort high`; with `reasoningEffort: low` it logged low; basalt answered OK both times

## screenshots

- `1-before-no-effort-control.png` — composer before: model picker only, no effort control
- `2-after-dark-chip.png` — new chip beside the model trigger, dark theme
- `3-after-dark-levels-open.png` — effort list open from the chip, dark theme
- `4-after-light-chip.png` — the chip in light theme
- `5-after-light-levels-open.png` — effort list open, light theme

## gaps

- the effort menu card still anchors to the model trigger, not to the chip itself; anchoring it to the chip is left undone
- the default high is a guess at basalt's own default, not a measured value
