import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as RepoMap from '@deepseek-ai/dsh-repo-map'
import { buildRepoMap, extractSymbols, rank, renderMap, skipped, type MapFile } from '@deepseek-ai/dsh-repo-map'

const limits = { maxChars: 4000, maxFiles: 2000, maxSymbols: 12, gitTimeoutMs: 3000 }

async function tree(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-repo-map-')))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

const sample = {
  'src/core.ts': 'export class Engine {}\nexport function runEngine() {}\nexport const LIMIT = 3\n',
  'src/a.ts': "import { Engine } from './core.ts'\nexport const a = new Engine()\n",
  'src/b.ts': "import { runEngine } from './core'\nrunEngine()\n",
  'src/util.ts': 'export function helperThing() {}\n',
  'README.md': '# demo\n',
  'node_modules/x/index.js': 'export function hidden() {}\n',
  'pnpm-lock.yaml': 'lock\n',
  'logo.png': 'png',
  'dist/out.js': 'export function built() {}\n',
}

async function fixture(config: RepoMap.Config | undefined, files: Record<string, string> = sample) {
  const root = await tree(files)
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeRuntimeContext: true } })
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(WorkingDirectory, {})
  await ctx.plugin(RepoMap, config)
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(brandString<SessionId>('repo-map'), {}, { cwd: root })
  return {
    ctx, root,
    assemble: async () => renderContextSnapshot(await ctx.systemPrompt.assemble({ agent, scope: agent })),
    async [Symbol.asyncDispose]() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}

describe('symbol extraction', () => {
  it('reads top-level JavaScript and TypeScript declarations, only the exported ones when a module exports', () => {
    const source = [
      'export function alpha() {}', 'export default class Beta {}', 'const gamma = 1', 'export async function delta() {}',
      'export interface Shape {}', 'export type Id = string', 'export enum Mode { A }', 'function* gen() {}',
      '  function nested() {}', 'class Inner { method() {} }',
    ].join('\n')
    expect(extractSymbols('x.ts', source)).toEqual(['alpha()', 'class Beta', 'delta()', 'Shape', 'Id', 'Mode'])
    expect(extractSymbols('script.mjs', source.replace(/export (default )?/g, ''))).toEqual(['alpha()', 'class Beta', 'gamma', 'delta()', 'Shape', 'Id', 'Mode', 'gen()', 'class Inner'])
  })

  it('reads Python defs, classes and constants, leaving private and nested names out', () => {
    const source = 'import os\nMAX_SIZE = 3\nTIMEOUT: int = 5\nclass Parser:\n    def method(self): pass\ndef parse(x):\n    pass\nasync def fetch(): pass\ndef _private(): pass\n'
    expect(extractSymbols('mod.py', source)).toEqual(['MAX_SIZE', 'TIMEOUT', 'class Parser', 'parse()', 'fetch()'])
  })

  it('reads Go, Rust and Java declarations through the generic pattern', () => {
    expect(extractSymbols('main.go', 'package main\nfunc Serve() {}\nfunc (s *Server) Close() {}\ntype Server struct {}\n'))
      .toEqual(['Serve()', 'Close()', 'Server'])
    expect(extractSymbols('lib.rs', 'pub fn open() {}\npub(crate) struct Db;\nimpl Db {}\npub trait Store {}\n'))
      .toEqual(['open()', 'class Db', 'Db', 'class Store'])
    expect(extractSymbols('App.java', 'public final class App {\n  public void run() {}\n}\n')).toEqual(['class App'])
    expect(extractSymbols('notes.md', 'function looksLikeCode() {}')).toEqual([])
  })

  it('skips dependencies, build output, lockfiles and binaries', () => {
    expect(['node_modules/a/b.js', 'dist/x.js', 'pkg/__pycache__/m.pyc', 'Cargo.lock', 'img/logo.png', 'app.min.js'].filter(skipped)).toHaveLength(6)
    expect(skipped('src/lib/build.ts')).toBe(false)
  })
})

describe('ranking and budget', () => {
  it('ranks by references from imports and declaration names, then by size', async () => {
    const root = await tree(sample)
    try {
      const map = await buildRepoMap(root, limits)
      const lines = map.text.split('\n').slice(1)
      expect(lines[0]).toBe('src/core.ts [2 refs]: class Engine, runEngine(), LIMIT')
      expect(map.text).not.toMatch(/node_modules|pnpm-lock|logo\.png|dist\//)
      expect(lines.slice(1)).toEqual(['src/a.ts: a', 'src/b.ts', 'src/util.ts: helperThing()', 'README.md'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it.each([true, false])('honors .gitignore with git listing %s', async (git) => {
    const root = await tree({ '.gitignore': 'secret/\n*.gen.ts\n', 'keep.ts': 'export const kept = 1\n', 'secret/a.ts': 'x', 'out.gen.ts': 'x' })
    try {
      if (git) execFileSync('git', ['init', '-q'], { cwd: root })
      const map = await buildRepoMap(root, limits)
      expect([...map.files].sort()).toEqual(['.gitignore', 'keep.ts'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('orders equal reference counts by size, larger first', () => {
    const file = (path: string, size: number, refs: number): MapFile => ({ path, size, refs, symbols: [] })
    expect(rank([file('small', 1, 0), file('big', 9, 0), file('used', 1, 3)]).map(entry => entry.path)).toEqual(['used', 'big', 'small'])
  })

  it('cuts whole lines at the character budget and counts the files left out', () => {
    const files = Array.from({ length: 50 }, (_, index): MapFile => ({ path: `src/file${index}.ts`, size: 1, refs: 0, symbols: [`fn${index}()`] }))
    const text = renderMap(files, 600, 12)
    expect(text.length).toBeLessThanOrEqual(600)
    expect(text).toMatch(/\n\(\+\d+ more files\)$/)
    expect(text).toContain('src/file0.ts: fn0()')
    expect(renderMap(files, 10, 12)).toBe('')
    expect(renderMap([{ path: 'a.ts', size: 1, refs: 0, symbols: ['a', 'b', 'c'] }], 4000, 2)).toContain('a.ts: a, b, +1 more')
  })
})

describe('repo-map plugin', () => {
  it('adds nothing when off by default', async () => {
    await using off = await fixture(undefined)
    await using on = await fixture({ enabled: true })
    expect(await off.assemble()).toBe('')
    expect(await on.assemble()).toContain((await buildRepoMap(on.root, limits)).text)
  })

  it('rebuilds after a file tool reports a new file version, but not after a repeated read', async () => {
    await using f = await fixture({ enabled: true })
    const core = join(f.root, 'src', 'core.ts')
    const target = { targetKey: FsTargetKey(core), displayPath: core }
    const exec = {}
    expect(await f.assemble()).toContain('runEngine()')
    f.ctx.emit('fs/observed', target, { kind: 'present', version: FsVersion('v1') }, exec)
    await writeFile(core, 'export function renamedEngine() {}\n')
    f.ctx.emit('fs/observed', target, { kind: 'present', version: FsVersion('v1') }, exec)
    expect(await f.assemble()).toContain('runEngine()')
    f.ctx.emit('fs/observed', target, { kind: 'present', version: FsVersion('v2') }, exec)
    const refreshed = await f.assemble()
    expect(refreshed).toContain('renamedEngine()')
    expect(refreshed).not.toContain('runEngine()')
    const created = join(f.root, 'src', 'fresh.ts')
    await writeFile(created, 'export function freshlyAdded() {}\n')
    f.ctx.emit('fs/observed', { targetKey: FsTargetKey(created), displayPath: created }, { kind: 'present', version: FsVersion('n1') }, exec)
    expect(await f.assemble()).toContain('freshlyAdded()')
  })

  it('keeps the first map when refreshOnChange is false', async () => {
    await using f = await fixture({ enabled: true, refreshOnChange: false })
    const created = join(f.root, 'src', 'fresh.ts')
    expect(await f.assemble()).not.toContain('freshlyAdded')
    await writeFile(created, 'export function freshlyAdded() {}\n')
    f.ctx.emit('fs/observed', { targetKey: FsTargetKey(created), displayPath: created }, { kind: 'present', version: FsVersion('n1') }, {})
    expect(await f.assemble()).not.toContain('freshlyAdded')
  })
})
