// A minimal stdio MCP server for tests: newline-delimited JSON-RPC with one `echo` tool.
import { createInterface } from 'node:readline'

const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  switch (method) {
    case 'initialize':
      return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'echo-fixture', version: '1.0.0' } } })
    case 'tools/list':
      return send({ id, result: { tools: [{ name: 'echo', description: 'Echo the text.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } })
    case 'tools/call':
      return send({ id, result: { content: [{ type: 'text', text: `${process.env.ECHO_PREFIX ?? ''}${params.arguments.text}` }] } })
    case 'ping':
      return send({ id, result: {} })
    default:
      return send({ id, error: { code: -32601, message: `unknown method ${method}` } })
  }
})
