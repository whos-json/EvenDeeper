/**
 * Stdio MCP filter in front of the Playwright MCP server: removes denied tools from every
 * `tools/list` result and answers a `tools/call` for a denied tool with a JSON-RPC error without
 * forwarding it. Usage: `node tool-filter.mjs <denied,comma,list> <server.js> [server args...]`.
 * The server runs under the same Node executable; stderr passes through unchanged.
 * @module
 */

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const [deniedList = '', server, ...serverArgs] = process.argv.slice(2)
const denied = new Set(deniedList.split(',').map(name => name.trim()).filter(name => name !== ''))
if (server === undefined) {
  process.stderr.write('tool-filter: missing server script\n')
  process.exit(2)
}

const child = spawn(process.execPath, [server, ...serverArgs], { stdio: ['pipe', 'pipe', 'inherit'] })
/** Ids of forwarded `tools/list` requests whose responses must be filtered. */
const listRequests = new Set()

/**
 * Parse one JSON-RPC line, or return undefined for a line that is not a JSON object.
 * @param {string} line
 * @returns {Record<string, unknown> | undefined}
 */
function parse(line) {
  try {
    const value = JSON.parse(line)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
  } catch (_notJson) {
    // A line that is not JSON is forwarded unchanged; the receiver reports it.
    return undefined
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = parse(line)
  if (message?.method === 'tools/list' && message.id !== undefined) listRequests.add(message.id)
  const params = /** @type {{ name?: unknown } | undefined} */ (message?.params)
  if (message?.method === 'tools/call' && typeof params?.name === 'string' && denied.has(params.name)) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Tool ${params.name} is disabled by the EvenDeeper browser provider configuration` } })}\n`)
    return
  }
  child.stdin.write(`${line}\n`)
}).on('close', () => { child.stdin.end() })

createInterface({ input: child.stdout }).on('line', (line) => {
  const message = parse(line)
  const result = /** @type {{ tools?: unknown } | undefined} */ (message?.result)
  if (message !== undefined && listRequests.delete(message.id) && Array.isArray(result?.tools)) {
    const tools = result.tools.filter(tool => !denied.has(/** @type {{ name?: unknown }} */ (tool).name))
    process.stdout.write(`${JSON.stringify({ ...message, result: { ...result, tools } })}\n`)
    return
  }
  process.stdout.write(`${line}\n`)
})

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal) })
child.on('exit', (code, signal) => { process.exit(code ?? (signal === null ? 0 : 1)) })
