import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fromClaudeRule, readSettingsRules } from '../src/settings.ts'

describe('Claude Code settings rules', () => {
  it('renames Claude Code tools and keeps specifiers', () => {
    expect(fromClaudeRule('Bash(git push:*)')).toEqual(['bash(git push:*)', 'pwsh(git push:*)'])
    expect(fromClaudeRule('Edit(src/**)')).toEqual(['edit(src/**)', 'write(src/**)', 'apply_patch(src/**)', 'str_replace_editor(src/**)'])
    expect(fromClaudeRule('Write(src/**)')).toEqual(['edit(src/**)', 'write(src/**)', 'apply_patch(src/**)', 'str_replace_editor(src/**)'])
    expect(fromClaudeRule('Agent')).toEqual(['agent', 'subagent', 'subagent_fork'])
    expect(fromClaudeRule('TodoWrite')).toEqual(['todo_write'])
    expect(fromClaudeRule('Read')).toEqual(['read', 'read_image'])
    expect(fromClaudeRule('mcp__x__y')).toEqual(['mcp__x__y'])
    // Object prototype keys are not tool names.
    expect(fromClaudeRule('constructor')).toEqual(['constructor'])
  })

  it('reads permissions, ignores a missing file and warns on a broken one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-settings-'))
    const good = join(dir, 'settings.json')
    writeFileSync(good, JSON.stringify({ hooks: {}, permissions: { deny: ['Bash(rm:*)'], allow: ['Read', 7] } }))
    const warnings: string[] = []
    expect(readSettingsRules(good, m => warnings.push(m))).toEqual({
      deny: ['bash(rm:*)', 'pwsh(rm:*)'], allow: ['read', 'read_image'], ask: [], trustedProjects: [],
    })
    expect(readSettingsRules(join(dir, 'missing.json'), m => warnings.push(m))).toEqual({ allow: [], deny: [], ask: [], trustedProjects: [] })
    expect(warnings).toEqual([])
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, '{ nope')
    expect(readSettingsRules(bad, m => warnings.push(m))).toEqual({ allow: [], deny: [], ask: [], trustedProjects: [] })
    expect(warnings).toHaveLength(1)
  })
})
