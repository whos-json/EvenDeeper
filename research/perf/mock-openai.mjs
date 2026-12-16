// tiny openai-compatible chat completions mock: answers instantly, scripted by step count, records every request.
// the step is the number of tool results already in the request, so replies are deterministic per conversation.
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

// tool calls cycled through by the step scenario; bench.mjs seeds src/a.txt with "marker 0" and grep-able lines.
function toolCall(step) {
  const n = step % 3
  if (n === 0) return { name: 'read', args: { file_path: 'src/a.txt' } }
  // one file: rg prints multi-file results in thread order, which would make the request bodies nondeterministic.
  if (n === 1) return { name: 'grep', args: { pattern: 'line 1', path: 'src/a.txt' } }
  return { name: 'edit', args: { file_path: 'src/a.txt', old_string: `marker ${step - 2}`, new_string: `marker ${step + 1}` } }
}

function chunk(delta, finish = null) {
  return 'data: ' + JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', created: 0, model: 'mock', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n'
}
const USAGE = 'data: ' + JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', created: 0, model: 'mock', choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + '\n\n'

/**
 * start the mock on 127.0.0.1:port.
 * @param {{ port: number, steps: number }} opts - steps = model replies in the main conversation (steps-1 tool calls, then text).
 * @returns {{ server, log: Array<{main: boolean, step: number, arrived: number, responded: number}>, setOut(dir: string): void }}
 */
export function startMock({ port, steps }) {
  const log = []
  let outDir
  const state = { steps }
  const server = createServer((req, res) => {
    const arrived = performance.now()
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404).end(); return }
      const parsed = JSON.parse(body)
      // the title request carries no tools; answer it with text and keep it out of the loop timing.
      const main = Array.isArray(parsed.tools) && parsed.tools.length > 0
      const step = parsed.messages.filter((m) => m.role === 'tool').length
      if (outDir) appendFileSync(join(outDir, main ? 'requests.main.jsonl' : 'requests.other.jsonl'), body.replace(/\r?\n/g, '\\n') + '\n')
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (main && step < state.steps - 1) {
        const c = toolCall(step)
        res.write(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${step}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }] }))
        res.write(chunk({}, 'tool_calls'))
      } else {
        res.write(chunk({ role: 'assistant', content: main ? 'done' : 'Perf run' }))
        res.write(chunk({}, 'stop'))
      }
      res.write(USAGE)
      res.end('data: [DONE]\n\n')
      log.push({ main, step, arrived, responded: performance.now() })
    })
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    server, log, state,
    reset(dir, steps) { log.length = 0; outDir = dir; state.steps = steps; if (dir) mkdirSync(dir, { recursive: true }) },
  })))
}
