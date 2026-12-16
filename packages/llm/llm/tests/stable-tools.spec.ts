import { describe, expect, it } from 'vitest'
import { stableTools } from '../src/stable-tools.ts'

describe('request prefix', () => {
  it('reuses stable declarations when plugins start in different orders', () => {
    const first = Object.freeze([{name:'read'}, {name:'write'}])
    expect(stableTools(first)).toBe(first)
    expect(JSON.stringify(stableTools([...first].reverse()))).toEqual(JSON.stringify(first))
    expect(stableTools(undefined)).toBeUndefined()
  })
})
