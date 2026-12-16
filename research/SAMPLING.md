# sampling and thinking settings

does EvenDeeper send the model the sampling and reasoning settings Qwen recommends? short answer: it sends none, so basalt's defaults apply. those defaults happen to be Qwen4's own thinking-mode set, so the main path is already right by accident. the title request isn't: it thinks at full effort for a 4k-token title. a provider can now set sampling per model, and [uat/sampling.patch.yml](uat/sampling.patch.yml) is the overlay to A/B it.

- **model:** `qwen4-abliterated-nvfp4` (Qwen4-35B-A3B) on basalt 0.7.3, `http://127.0.0.1:8080/v1`, 4 slots, 196,608 context.
- **captured:** 2026-12-16, a `reply ok` headless run through [uat/capture-proxy.mjs](uat/capture-proxy.mjs) with basalt + evendeeper overlays, then again with the sampling overlay added.

## what each harness sends

| field | EvenDeeper today (main / title) | original DSH (upstream 0.3.0-rc.2) | Claude Code 2.1.332 ([request-audit §4](forensics/request-audit.md#4-request-parameters)) | EvenDeeper + sampling overlay (main / title) |
| --- | --- | --- | --- | --- |
| endpoint | `/v1/chat/completions` | same | `/v1/messages` | same |
| temperature | not sent | not sent | not sent | 0.6 / 0.7 |
| top_p | not sent | not sent | not sent | 0.95 / 0.8 |
| top_k | not sent | not sent | not sent | 20 / 20 |
| min_p | not sent | not sent | not sent | 0 / 0 |
| presence_penalty | not sent | not sent | not sent | 0 / 1.5 |
| repetition_penalty | not sent | not sent | not sent | 1 / 1 |
| max tokens | `max_completion_tokens: 32000` / `4096` | `max_completion_tokens: 128000` (the old default) / 4096 | `max_tokens: 32000` | same as today |
| thinking switch | none, so basalt's default (on, `high`) | none | `thinking: {type: adaptive}` + `output_config.effort: high` | `reasoning_effort: high` / `none` |
| past reasoning | every earlier assistant turn's `reasoning_content` sent back (`historyReasoning: all`, the default) | same (no `historyReasoning` switch upstream) | every `thinking` block kept (`clear_thinking` keep all) | same, on purpose |
| tool_choice / parallel_tool_calls | not sent | not sent | not sent | not sent |
| other | `stream`, `stream_options.include_usage`, `store: false` | same | `cache_control`, `metadata` | same |

original DSH wasn't re-captured: its pi-ai adapter builds the request the same way (static check of commit `3a529451`), with a 128,000 default output cap and no history switch.

## what basalt does with it

from `GET /props`, `GET /v1/models` and basalt's source (`serve/frontend.py`, `serve/models/qwen4.py`, `serve/models/qwen4_encoding.py`):

- **sampling defaults** come from the checkpoint's `generation_config.json`: temperature 1.0, top_p 0.95, top_k 20, no max tokens. min_p, presence, frequency and repetition penalties are off. request fields win. it also takes `min_p`, `presence_penalty`, `frequency_penalty`, `repetition_penalty` with `penalty_last_n`, `seed`, and its own `thinking_temperature`.
- **thinking** is on unless the request turns it off. it reads `reasoning_effort` (max/xhigh/high/medium/low/none), `enable_thinking`, `thinking`, `reasoning: {effort|enabled}`, `reasoning_budget` and `chat_template_kwargs`. with nothing sent, Qwen4's encoder uses `high`. `none` gives `<think></think>`.
- **past reasoning:** the qwen4 encoder defaults to `preserve_thinking=True`, so every `reasoning_content` the client sends goes into the prompt. `chat_template_kwargs.preserve_reasoning` arrives as `preserve_reasoning`, which Qwen4's renderer drops, so on this model the client can't turn it off from the request. the only lever is not sending past reasoning (`historyReasoning: current-turn`).
- `/props` advertises tool calls, parallel tool calls, reasoning effort, system role and preserve reasoning.

## what Qwen recommends

| model card | mode | temp | top_p | top_k | min_p | presence | repetition | past thinking in history | output length |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | thinking | 1.0 | 0.95 | 20 | 0 | 0 | 1.0 | kept: `preserve_thinking` on by default, the example appends `reasoning_content` | 262,144 reasoning, 131,072 answer |
| Qwen4-35B-A3B | non-thinking (`off`) | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | | |
| [Qwen3.6-35B-A3B](https://huggingface.co/Qwen/Qwen3.6-35B-A3B) | thinking, general | 1.0 | 0.95 | 20 | 0 | 1.5 | 1.0 | `preserve_thinking` option; trained to use it; saves tokens in agent loops | 32,768 (81,920 hard) |
| Qwen3.6-35B-A3B | thinking, precise coding | 0.6 | 0.95 | 20 | 0 | 0 | 1.0 | | |
| Qwen3.6-35B-A3B | non-thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | | |
| [Qwen3.5-35B-A3B](https://huggingface.co/Qwen/Qwen3.5-35B-A3B) | thinking, general / precise coding | 1.0 / 0.6 | 0.95 | 20 | 0 | 1.5 / 0 | 1.0 | drop it: history should hold only the final output | 32,768 (81,920 hard) |
| Qwen3.5-35B-A3B | non-thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | | |
| [Qwen3-30B-A3B](https://huggingface.co/Qwen/Qwen3-30B-A3B) | thinking | 0.6 | 0.95 | 20 | 0 | 0 to 2 if it repeats | | drop it | 32,768 (38,912 hard) |
| Qwen3-30B-A3B | non-thinking | 0.7 | 0.8 | 20 | 0 | | | | |
| [Qwen3-Coder-30B-A3B-Instruct](https://huggingface.co/Qwen/Qwen3-Coder-30B-A3B-Instruct) | no thinking | 0.7 | 0.8 | 20 | | | 1.05 | | 65,536 |

also: [vLLM's Qwen4 recipe](https://recipes.vllm.ai/Qwen/Qwen4-35B-A3B.md) gives the same thinking and non-thinking sets, with efforts xhigh/high (default)/low/none. every card says never to use greedy decoding.

what that means here:

- **main loop:** EvenDeeper already runs Qwen4's thinking set (basalt defaults = card), thinking at `high`, past reasoning kept, which Qwen4 is trained for. Qwen3/3.5's "drop past thinking" advice doesn't apply to this model. it would for a Qwen3/3.5 checkpoint, via `historyReasoning: current-turn`.
- **the one open question** is temperature 0.6 (the Qwen3.5/3.6 precise-coding set) against 1.0 (Qwen4's single set). Qwen4's card doesn't split coding out, so that's a benchmark question, not a settled answer. the overlay runs the 0.6 arm.
- **title and other short side requests** currently think at `high` with a 4096 cap. the overlay declares the efforts, so a request asking for `off` really sends `reasoning_effort: none` and gets the non-thinking set.
- **output cap:** 32,000 is under Qwen4's 131k answer / 262k reasoning advice, but each slot shares a 196k context with a ~15-100k prompt, so raising it buys little. left alone.
- auto-review asks for `temperature: 0`. with the overlay, the model's `samplingParams.temperature` wins over that (pi-ai merges model sampling over the request's temperature), which follows the no-greedy advice anyway.

## the config surface

already there in `@deepseek-ai/dsh-llm-pi-ai`, nothing new needed:

- thinking switch: `reasoning` (route default level), per-model `reasoningEfforts` (levels → wire spellings, `off: none`), `compat.supportsReasoningEffort`, `compat.thinkingFormat` (`qwen`, `qwen-chat-template`, `chat-template` with `chatTemplateKwargs` + `$var: thinking.enabled`, ...), `thinkingBudgets`.
- past reasoning: `historyReasoning: all | current-turn`.
- output cap: per-model `maxTokens`.

added (the only gap): per-model `samplingParams` and `samplingParamsByThinkingLevel` on `models` entries and `modelOverrides`. they map straight onto pi-ai's `Model.samplingParams` / `samplingParamsByThinkingLevel`, which its OpenAI-compatible adapters (Chat Completions, Responses) merge into the body after the named fields. Anthropic Messages ignores them. an absent or empty dict leaves the request unchanged, so shipped defaults don't move.

## the overlay

[uat/sampling.patch.yml](uat/sampling.patch.yml) restates the basalt row (a config override replaces the whole entry) with:

- `reasoning: high`, `compat.supportsReasoningEffort: true`, `reasoningEfforts: {off: none, low, high, xhigh}`
- `samplingParams`: temperature 0.6, top_p 0.95, top_k 20, min_p 0, presence 0, repetition 1 (thinking, precise coding)
- `samplingParamsByThinkingLevel.off`: temperature 0.7, top_p 0.8, presence 1.5 (non-thinking)
- `historyReasoning: all`

```
pnpm dsh headless --patch research/uat/basalt.patch.yml --patch research/uat/evendeeper.patch.yml \
  --patch research/uat/sampling.patch.yml "task"
```

captured with the overlay: the main request carried `reasoning_effort: high, temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0, repetition_penalty: 1`, and the title request `reasoning_effort: none, temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 1.5`. not benchmarked yet: run it against the plain basalt + evendeeper arm on the hard and complex suites before changing anything shipped.
