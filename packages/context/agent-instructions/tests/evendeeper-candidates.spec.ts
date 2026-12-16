import { describe, expect, it } from 'vitest'
import { resolveConfig } from '../src/config.ts'

describe('default instruction candidates', () => {
  it('load EVENDEEPER.md and EVENDEEPER.local.md after the AGENTS and CLAUDE files', () => {
    const resolved = resolveConfig({ maxBytes: 65536 })
    expect(resolved.instructionFileCandidates).toEqual(['AGENTS.md', 'CLAUDE.md', 'EVENDEEPER.md'])
    expect(resolved.localInstructionFileCandidates).toEqual(['AGENTS.local.md', 'CLAUDE.local.md', 'EVENDEEPER.local.md'])
  })
})
