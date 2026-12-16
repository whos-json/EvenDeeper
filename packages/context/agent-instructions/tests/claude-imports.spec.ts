import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { loadBaselineInstructions } from '@deepseek-ai/dsh-agent-instructions'
import { expandImports, MAX_IMPORT_DEPTH } from '../src/imports.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'dsh-claude-imports-')))
  dirs.push(dir)
  return dir
}

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

describe('CLAUDE.md @imports', () => {
  it('replaces relative imports outside code, leaves missing files and code literal, and stops cycles', async () => {
    const root = await temp()
    await write(join(root, 'docs/extra.md'), 'Extra rule. See @../CLAUDE.md and @nested/deep.md\n')
    await write(join(root, 'docs/nested/deep.md'), 'Deep rule.')
    const text = 'Main rule.\n@docs/extra.md\nMissing: @docs/none.md.\nInline `@docs/extra.md` and mail a@b.c\n```\n@docs/extra.md\n```\n'
    await write(join(root, 'CLAUDE.md'), text)
    const reads: string[] = []
    const out = await expandImports(text, join(root, 'CLAUDE.md'), async (path) => {
      reads.push(path)
      try {
        return await readFile(path, 'utf8')
      } catch (error) {
        // `error` is the expected missing-file case: an unreadable import stays literal.
        return undefined
      }
    })
    expect(out).toBe('Main rule.\nExtra rule. See @../CLAUDE.md and Deep rule.\nMissing: @docs/none.md.\nInline `@docs/extra.md` and mail a@b.c\n```\n@docs/extra.md\n```\n')
    // The cycle back to CLAUDE.md is never read.
    expect(reads.filter(path => path.endsWith('CLAUDE.md'))).toEqual([])
  })

  it(`follows at most ${MAX_IMPORT_DEPTH} levels of imports`, async () => {
    const files = new Map<string, string>()
    for (let level = 0; level <= MAX_IMPORT_DEPTH + 1; level += 1) files.set(join(tmpdir(), `l${level}.md`), `L${level} @l${level + 1}.md`)
    const out = await expandImports(files.get(join(tmpdir(), 'l0.md'))!, join(tmpdir(), 'l0.md'), path => Promise.resolve(files.get(path)))
    expect(out).toBe(`L0 L1 L2 L3 L4 L5 @l6.md`)
  })

  it('loads ~/.claude/CLAUDE.md as user memory with its imports expanded, and not when the root is off', async () => {
    const root = await temp()
    const home = await temp()
    await mkdir(join(root, '.git'))
    await write(join(root, 'CLAUDE.md'), 'Project rule. @docs/extra.md')
    await write(join(root, 'docs/extra.md'), 'Imported rule.')
    await write(join(home, '.claude/CLAUDE.md'), 'Claude user rule.')
    const base = { cwd: root, maxBytes: 65536, dshHome: join(home, '.dsh'), agentsHome: join(home, '.agents') }
    const on = await loadBaselineInstructions({ ...base, claudeHome: join(home, '.claude') })
    expect(on?.text).toContain('Claude user rule.')
    expect(on?.text).toContain('Project rule. Imported rule.')
    const off = await loadBaselineInstructions(base)
    expect(off?.text).not.toContain('Claude user rule.')
    expect(off?.text).toContain('Project rule. Imported rule.')
  })
})
