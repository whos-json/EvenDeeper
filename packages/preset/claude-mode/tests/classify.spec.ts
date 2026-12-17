import { describe, expect, it } from 'vitest'
import { classifyTurn } from '@deepseek-ai/dsh-claude-mode'

describe('classifyTurn', () => {
  it.each([
    ['How does the session store persist events?', 'answer'],
    ['Explain the preset registry', 'answer'],
    ['How do I add a new tool?', 'answer'],
    ['What is wrong with foo.ts? Fix it.', 'direct'],
    ['Can you fix the typo in README.md?', 'direct'],
    ['Rename `fooBar` to `barBaz` in src/util.ts', 'direct'],
    ['Fix the off-by-one in paginate()', 'direct'],
    ['1. add a parser\n2. wire it into the CLI\n3. write tests', 'direct'],
    ['1. add a parser\n2. wire it into the CLI\n3. write tests\n4. document it\n5. update the changelog', 'coordinate'],
    ['Add a parser in parse.js, wire it into cli.js and add tests in parse.test.js', 'coordinate'],
    ['Refactor the auth module across all packages and update the callers', 'coordinate'],
    ['Add a cache to api.ts, then update client.ts, and then write tests in api.spec.ts', 'coordinate'],
    ['Implement the export feature end-to-end', 'coordinate'],
  ] as const)('%s -> %s', (text, route) => {
    expect(classifyTurn(text).route).toBe(route)
  })

  it('routes a long change request to coordination', () => {
    expect(classifyTurn(`Update the handler so that ${'it keeps behaving well '.repeat(40)}`).route).toBe('coordinate')
    expect(classifyTurn(`Update the handler so that ${'it keeps behaving well '.repeat(40)}`, 10_000).route).toBe('direct')
  })

  it('names the matched signals', () => {
    expect(classifyTurn('Why does this fail?').signals).toEqual(['question-mark'])
  })

  it('attaches uncertainty causes only when uncertainty routing is on', () => {
    const text = 'The README says the flag defaults to on, but the code disagrees; which approach should I take?'
    expect(classifyTurn(text).uncertainty).toBeUndefined()
    const decision = classifyTurn(text, 600, true)
    expect(decision.route).toBe('answer')
    expect(decision.uncertainty?.map(u => u.cause)).toEqual(['conflicting-evidence', 'competing-approaches'])
  })
})
