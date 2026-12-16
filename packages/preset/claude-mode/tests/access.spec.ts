import { describe, expect, it } from 'vitest'
import { accessDenial, BUILT_IN_AGENT_TYPES, builtInPersona, childToolFilter, composeChildPrompt, parseTypeHeader, renderTypeHeader, SUBAGENT_PERSONA } from '@deepseek-ai/dsh-claude-mode'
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
      call('agent', { subagent_type: 'explore' }),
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
      const prompt = composeChildPrompt(header, 'do it')
      expect(parseTypeHeader(`Agent lead sent a message: ${prompt}`)).toEqual(header)
      expect(prompt.startsWith(renderTypeHeader(header))).toBe(true)
    }
    expect(parseTypeHeader('do it [agent type: worker; access: all; project-instructions: on]')).toBeUndefined()
  })
})

describe('child tool visibility', () => {
  const visible = ['read', 'grep', 'glob', 'bash', 'pwsh', 'write', 'edit', 'apply_patch', 'todo_write', 'agent', 'send_message', 'run_code']

  it('hides tools a read-only type may not call, keeping read tools, shells and runtime tools', () => {
    expect(childToolFilter(BUILT_IN_AGENT_TYPES.explore.access, visible)).toEqual({ deny: ['write', 'edit', 'apply_patch', 'todo_write', 'agent'] })
    expect(childToolFilter(BUILT_IN_AGENT_TYPES.plan.access, visible)).toEqual({ deny: ['write', 'edit', 'apply_patch', 'todo_write', 'agent'] })
  })

  it('hides every tool outside a custom tool list, matching names case-insensitively', () => {
    expect(childToolFilter({ kind: 'tools', tools: ['read', 'grep'] }, ['Read', 'grep', 'write', 'structured_output']))
      .toEqual({ deny: ['write'] })
  })

  it('hides nothing for full-access types or when every visible tool is allowed', () => {
    expect(childToolFilter(BUILT_IN_AGENT_TYPES.worker.access, visible)).toBeUndefined()
    expect(childToolFilter(BUILT_IN_AGENT_TYPES.explore.access, ['read', 'grep'])).toBeUndefined()
    expect(childToolFilter({ kind: 'tools', tools: [] }, ['run_code'])).toBeUndefined()
  })
})

describe('child persona', () => {
  it('puts the shared subagent persona before the type instructions and keeps them out of the task message', () => {
    const persona = builtInPersona(BUILT_IN_AGENT_TYPES.explore)
    expect(persona.startsWith(SUBAGENT_PERSONA)).toBe(true)
    expect(persona.endsWith(BUILT_IN_AGENT_TYPES.explore.instructions)).toBe(true)
    expect(composeChildPrompt(explore, 'find x')).not.toContain(BUILT_IN_AGENT_TYPES.explore.instructions)
  })
})
