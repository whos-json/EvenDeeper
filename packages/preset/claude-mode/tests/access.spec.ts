import { describe, expect, it } from 'vitest'
import { accessDenial, BUILT_IN_AGENT_TYPES, composeChildPrompt, parseTypeHeader, renderTypeHeader } from '@deepseek-ai/dsh-claude-mode'
import type { AgentTypeHeader } from '@deepseek-ai/dsh-claude-mode'

const explore: AgentTypeHeader = { type: 'explore', access: BUILT_IN_AGENT_TYPES.explore.access, omitProjectInstructions: true }
const call = (name: string, args: Record<string, unknown>) => ({ name, arguments: args })

describe('agent type access', () => {
  it('lets explore read and search', () => {
    expect(accessDenial(explore, call('read', { file_path: 'a.ts' }), '/repo')).toBeUndefined()
    expect(accessDenial(explore, call('grep', { pattern: 'x' }), '/repo')).toBeUndefined()
    expect(accessDenial(explore, call('bash', { command: 'git log -3' }), '/repo')).toBeUndefined()
  })

  it('refuses explore writes, edits and mutating commands', () => {
    for (const exec of [
      call('write', { file_path: 'a.ts', content: 'x' }),
      call('edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }),
      call('bash', { command: 'rm -rf src' }),
      call('pwsh', { command: 'Remove-Item src -Recurse' }),
      call('todo_write', { todos: [] }),
    ]) {
      expect(accessDenial(explore, exec, '/repo')?.info).toEqual({ name: 'ClaudeModeError', code: 'READ_ONLY_AGENT' })
    }
  })

  it('limits a custom agent to its tools and lets workers call anything', () => {
    const reviewer: AgentTypeHeader = { type: 'reviewer', access: { kind: 'tools', tools: ['read', 'grep'] }, omitProjectInstructions: false }
    expect(accessDenial(reviewer, call('grep', {}), undefined)).toBeUndefined()
    expect(accessDenial(reviewer, call('write', {}), undefined)?.info?.code).toBe('TOOL_NOT_ALLOWED')
    const worker: AgentTypeHeader = { type: 'worker', access: { kind: 'all' }, omitProjectInstructions: false }
    expect(accessDenial(worker, call('write', {}), undefined)).toBeUndefined()
  })

  it('round-trips the type header through the delivered first message', () => {
    for (const header of [explore, { type: 'reviewer', access: { kind: 'tools', tools: ['read', 'web_fetch'] }, omitProjectInstructions: false } as const]) {
      const prompt = composeChildPrompt(header, 'instructions', 'do it')
      expect(parseTypeHeader(`Agent lead sent a message: ${prompt}`)).toEqual(header)
      expect(prompt.startsWith(renderTypeHeader(header))).toBe(true)
    }
    expect(parseTypeHeader('do it [agent type: worker; access: all; project-instructions: on]')).toBeUndefined()
  })
})
