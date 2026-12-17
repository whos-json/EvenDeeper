import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentCatalog, loadAgents, mapClaudeTools, parseAgentFile } from '@deepseek-ai/dsh-claude-mode'

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'claude-mode-agents-'))
  onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

describe('custom agent files', () => {
  it('parses Claude Code frontmatter and maps tool names', () => {
    const agent = parseAgentFile('/a/reviewer.md', '---\nname: reviewer\ndescription: Reviews diffs\ntools: Read, Grep, Bash(git diff:*), mcp__x\nmodel: basalt/qwen\n---\nYou review code.\n')
    expect(agent).toEqual({
      name: 'reviewer',
      description: 'Reviews diffs',
      prompt: 'You review code.',
      tools: ['read', 'read_image', 'grep', 'bash', 'pwsh', 'mcp__x'],
      model: { provider: 'basalt', model: 'qwen' },
      path: '/a/reviewer.md',
    })
    expect(mapClaudeTools(['Edit', 'Write', 'TodoWrite'])).toEqual(['edit', 'apply_patch', 'str_replace_editor', 'write', 'todo_write'])
    expect(mapClaudeTools('Agent, AskUserQuestion, constructor')).toEqual(['agent', 'subagent', 'subagent_fork', 'ask_user_question', 'constructor'])
  })

  it('inherits the route for Claude model aliases and omits tools when unset', () => {
    const agent = parseAgentFile('/a/x.md', '---\nname: x\ndescription: d\nmodel: sonnet\n---\nbody')
    expect(agent).not.toHaveProperty('model')
    expect(agent).not.toHaveProperty('tools')
  })

  it('reports invalid files instead of failing', () => {
    expect(parseAgentFile('/a', 'no frontmatter')).toEqual({ problem: 'missing YAML frontmatter' })
    expect(parseAgentFile('/a', '---\nname: [\n---\n')).toHaveProperty('problem')
    expect(parseAgentFile('/a', '---\nname: Bad Name\ndescription: d\n---\n')).toHaveProperty('problem')
    expect(parseAgentFile('/a', '---\nname: ok\n---\n')).toEqual({ problem: 'frontmatter requires a `description`' })
  })

  it('loads directories in precedence order and warns on unusable files', () => {
    const user = tempDir()
    const project = tempDir()
    writeFileSync(join(user, 'helper.md'), '---\nname: helper\ndescription: user copy\n---\nu')
    writeFileSync(join(project, 'helper.md'), '---\nname: helper\ndescription: project copy\n---\np')
    writeFileSync(join(project, 'broken.md'), 'not an agent')
    writeFileSync(join(project, 'explore.md'), '---\nname: explore\ndescription: shadow\n---\nx')
    writeFileSync(join(project, 'notes.txt'), 'ignored')
    const warnings: string[] = []
    const agents = loadAgents([user, project, join(project, 'missing')], new Set(['explore']), message => warnings.push(message))
    expect([...agents.keys()]).toEqual(['helper'])
    expect(agents.get('helper')?.description).toBe('project copy')
    expect(warnings).toHaveLength(2)
    expect(warnings.join('\n')).toMatch(/broken\.md ignored: missing YAML frontmatter/)
    expect(warnings.join('\n')).toMatch(/explore\.md ignored: `explore` is a built-in agent type/)
  })

  it('reads project .claude/agents and .evendeeper/agents under the project root', () => {
    const root = tempDir()
    mkdirSync(join(root, '.claude', 'agents'), { recursive: true })
    mkdirSync(join(root, '.evendeeper', 'agents'), { recursive: true })
    writeFileSync(join(root, '.claude', 'agents', 'a.md'), '---\nname: a\ndescription: from claude\n---\n')
    writeFileSync(join(root, '.evendeeper', 'agents', 'b.md'), '---\nname: b\ndescription: from evendeeper\n---\n')
    const catalog = new AgentCatalog(new Set(), () => undefined)
    expect([...catalog.read(undefined, root, ['.claude/agents', '.evendeeper/agents']).keys()].sort()).toEqual(['a', 'b'])
  })

  it('refreshes edited user agents and preserves local overrides and opt-out', () => {
    const home = tempDir()
    const local = tempDir()
    mkdirSync(join(home, 'agents'))
    const file = join(home, 'agents', 'review.md')
    const define = (description: string) => `---\nname: review\ndescription: ${description}\n---\nInspect changes.\n`
    writeFileSync(file, define('original'))
    const catalog = new AgentCatalog(new Set(), () => undefined)
    expect(catalog.read(local, undefined, []).has('review')).toBe(false)
    const read = () => catalog.read(local, undefined, [], home).get('review')?.description
    expect(read()).toBe('original')
    writeFileSync(file, define('edited in place'))
    expect(read()).toBe('edited in place')
    writeFileSync(join(local, 'review.md'), define('local'))
    expect(read()).toBe('local')
  })
})
