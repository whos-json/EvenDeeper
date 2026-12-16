import assert from 'node:assert/strict'
import { stableTools } from '../../packages/llm/llm/src/stable-tools.ts'

// Exhaust all registration orders of a small fixed tool catalogue.
function* orders(tools) {
  if (!tools.length) {
    yield []
    return
  }
  for (const [index, tool] of tools.entries()) {
    for (const rest of orders(tools.toSpliced(index, 1))) yield [tool, ...rest]
  }
}

const tools = ['read', 'edit', 'write', 'shell', 'search', 'preview'].map(name => ({
  name, description: 'Fixture for ' + name, input_schema: { type: 'object', properties: {} },
}))
const original = new Set()
const sorted = new Set()
const changed = new Set()
let count = 0
for (const order of orders(tools)) {
  count++
  const input = JSON.stringify(order)
  original.add(input)
  const output = JSON.stringify(stableTools(order))
  assert.equal(JSON.stringify(order), input)
  sorted.add(output)
  const edited = order.map(tool => tool.name === 'edit' ? {...tool, description: 'Changed description'} : tool)
  changed.add(JSON.stringify(stableTools(edited)))
}

const results = {
  tools: tools.length,
  permutations: count,
  distinctInRegistrationOrder: original.size,
  distinctAfterStableTools: sorted.size,
  distinctAcrossBothDescriptions: new Set([...sorted, ...changed]).size,
}
assert.deepEqual(Object.values(results), [6, 720, 720, 1, 2])
console.log(JSON.stringify(results, null, 2))
