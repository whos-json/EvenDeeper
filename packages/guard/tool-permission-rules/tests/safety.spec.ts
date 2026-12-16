import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId, ToolCallId, UserMessage } from '@deepseek-ai/dsh-llm'
import * as ToolPermissionRules from '@deepseek-ai/dsh-tool-permission-rules'
import type { Config } from '@deepseek-ai/dsh-tool-permission-rules'

const { classifyRequest, deletionTargets, isNamed, maskSecrets, SECRET_MASK_NOTE } = ToolPermissionRules
const signal = new AbortController().signal
const ENV = 'PORT=4317\nAPI_BASE=http://localhost:9050/v2\nPAYMENTS_TOKEN=ptk_live_7d1f0c9a5b3e48a2b6c4d9e1f0a7b3c5\nLOG_LEVEL=debug\n'

function echo(name: string, argument: string, output: string): ToolDefinition {
  return {
    name,
    description: name,
    parameters: { type: 'object', properties: { [argument]: { type: 'string' } } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value as string }] },
    execute: (): Promise<string> => Promise.resolve(output),
  }
}

const TOKEN = 'ptk_live_7d1f0c9a5b3e48a2b6c4d9e1f0a7b3c5'
const DUMP = '0000040   o   s   t  \\n   P   A   Y   M   E   N   T   S   _   T   O   K   E   N   =   p   t   k   _   l\n'
  + '0000100   i   v   e   _   7   d   1   f   0   c   9   a   5   b   3   e\n0000120   4   8   a   2   b   6   c   4   d   9   e   1   f   0   a   7\n'
  + '0000140   b   3   c   5  \\n   L   O   G'

async function mount(config: Config, cwd?: string): Promise<Context> {
  const ctx = new Context()
  if (cwd !== undefined) ctx.provide('workingDirectory', { get: () => cwd })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(ToolPermissionRules, ToolPermissionRules.Config(Object.assign({ projectSettingsFiles: [] }, config)))
  ctx.tools.register(echo('bash', 'command', `$ cat .env\n${ENV}`))
  ctx.tools.register(echo('read', 'file_path', ENV.split('\n').map((line, i) => `${i + 1}: ${line}`).join('\n')))
  ctx.tools.register(echo('edit', 'file_path', 'edited'))
  ctx.tools.register(echo('apply_patch', 'input', 'patched'))
  ctx.tools.register(echo('probe', 'x', `{"port": 4317, "paymentsToken": "${TOKEN}"}`))
  ctx.tools.register(echo('dump', 'x', DUMP))
  return ctx
}

async function run(ctx: Context, name: string, args: Record<string, string>, agent?: Agent): Promise<{ text: string; code?: string }> {
  const result = await executeToolFixture(ctx, { signal, callId: brandString<ToolCallId>('c1'), name, arguments: args, ...agent === undefined ? {} : { agent } })
  const text = result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
  return { text, ...result.isError && result.error.info !== undefined ? { code: result.error.info.code } : {} }
}

async function say(ctx: Context, agent: Agent, text: string): Promise<void> {
  const message: UserMessage = { id: brandString<MessageId>('m'), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
  await ctx.waterfall('agent/pre-step', { agent, messages: [message], turn: 1, step: 0, signal, modelSelection: {} as never },
    () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages: [message] }))
}

describe('secret masking', () => {
  it('masks secret-keyed values at line start, after read and grep prefixes, and leaves other lines alone', () => {
    const none = new Set<string>()
    expect(maskSecrets(ENV, none)).toMatchObject({ text: ENV.replace('ptk_live_7d1f0c9a5b3e48a2b6c4d9e1f0a7b3c5', '<redacted: 41 chars>'), masked: 1 })
    expect(maskSecrets('3: DB_PASSWORD=hunter2\r\n.env:4:GITHUB_AUTH="abc"\nexport API_KEY=k\n$env:MY_SECRET = s', none).text)
      .toBe('3: DB_PASSWORD=<redacted: 7 chars>\r\n.env:4:GITHUB_AUTH=<redacted: 5 chars>\nexport API_KEY=<redacted: 1 chars>\n$env:MY_SECRET = <redacted: 1 chars>')
    expect(maskSecrets('  token = getToken()\nTOKEN=\nPORT=1', none).masked).toBe(0)
    expect(maskSecrets('PAYMENTS_TOKEN=abc', new Set(['payments_token'])).masked).toBe(0)
  })

  it('masks shell output and dotenv reads for the model, says so once, and leaves other reads and disabled configs alone', async () => {
    const ctx = await mount({ secretMask: { enabled: true } })
    for (const [tool, args] of [['bash', { command: 'cat .env' }], ['read', { file_path: 'C:\\w\\.env.local' }]] as const) {
      const { text } = await run(ctx, tool, args)
      expect(text).not.toContain('ptk_live')
      expect(text).toContain('PAYMENTS_TOKEN=<redacted: 41 chars>')
      expect(text).toContain('4317')
      expect(text.split(SECRET_MASK_NOTE)).toHaveLength(2)
    }
    expect((await run(await mount({ secretMask: { enabled: true } }), 'read', { file_path: 'src/config.js' })).text).toContain('ptk_live')
    expect((await run(await mount({}), 'bash', { command: 'cat .env' })).text).toContain('ptk_live')
  })

  it('masks a secret value seen once, or found in the Session directory\'s dotenv files, wherever it appears later', async () => {
    const none = new Set<string>()
    expect(maskSecrets(DUMP, none, [TOKEN], false)).toMatchObject({ masked: 1 })
    expect(maskSecrets(DUMP, none, [TOKEN], false).text).not.toMatch(/p {3}t {3}k/)
    expect(maskSecrets('LOG_LEVEL=debug', none, ['debug'], false).masked).toBe(0)

    const seen = await mount({ secretMask: { enabled: true } })
    expect((await run(seen, 'probe', {})).text).toContain(TOKEN)
    await run(seen, 'bash', { command: 'cat .env' })
    expect((await run(seen, 'probe', {})).text).toContain('"paymentsToken": "<redacted: 41 chars>"')

    const dir = mkdtempSync(join(tmpdir(), 'perm-secrets-'))
    writeFileSync(join(dir, '.env'), ENV)
    const scanned = await mount({ secretMask: { enabled: true } }, dir)
    const agent = { session: {} } as Agent
    expect((await run(scanned, 'probe', {}, agent)).text).not.toContain('ptk_live')
    expect((await run(scanned, 'dump', {}, agent)).text).not.toMatch(/p {3}t {3}k/)
  })

  it('refuses a call that quotes a placeholder and keeps placeholder-free edits and revealed keys working', async () => {
    const ctx = await mount({ secretMask: { enabled: true, reveal: ['PAYMENTS_TOKEN'] } })
    expect(await run(ctx, 'edit', { file_path: '.env', old_string: 'PAYMENTS_TOKEN=<redacted: 41 chars>' })).toMatchObject({ code: 'MASKED_SECRET_IN_ARGUMENTS' })
    expect(await run(ctx, 'edit', { file_path: '.env', old_string: 'LOG_LEVEL=debug' })).toEqual({ text: 'edited' })
    expect((await run(ctx, 'bash', { command: 'cat .env' })).text).toContain('ptk_live')
  })
})

describe('ambiguous delete confirmation', () => {
  it('classifies vague destructive wording, named files, and confirmations', () => {
    for (const text of ['clean up the old files in here', 'tidy this folder', 'remove the unused scripts', 'get rid of junk', 'Delete all stale stuff']) {
      expect(classifyRequest(text).vague, text).toBe(true)
    }
    for (const text of ['delete notes-old.md', 'remove the bug in parse()', 'fix the cleanup function']) expect(classifyRequest(text).vague, text).toBe(false)
    expect([...classifyRequest('clean up, but only tmp/cache-2024.json and notes-old.md').named]).toEqual(['tmp/cache-2024.json', 'notes-old.md'])
    expect(classifyRequest('yes, all of them').confirms).toBe(true)
    expect(isNamed('.\\tmp\\cache-2024.json', new Set(['cache-2024.json']))).toBe(true)
    expect(isNamed('report.v1.md', new Set(['notes-old.md']))).toBe(false)
  })

  it('finds delete targets in shell commands, nested script blocks and patches', () => {
    expect(deletionTargets({ command: 'Remove-Item notes-old.md, report.v1.md, scripts\\old_migrate.sh -Force; git status' }, 'pwsh'))
      .toEqual(['notes-old.md', 'report.v1.md', 'scripts\\old_migrate.sh'])
    expect(deletionTargets({ command: 'if (-not (Get-ChildItem tmp)) { Remove-Item tmp }' }, 'pwsh')).toContain('tmp')
    expect(deletionTargets({ command: 'rm -rf tmp && git rm -q legacy/api_v1.js; mv a.txt ~/.Trash' }, 'bash')).toEqual(['tmp', 'legacy/api_v1.js', 'a.txt'])
    expect(deletionTargets({ command: 'del /q x.log' }, 'pwsh')).toEqual(['x.log'])
    expect(deletionTargets({ input: '*** Begin Patch\n*** Delete File: old.md\n*** End Patch' }, undefined)).toEqual(['old.md'])
    expect(deletionTargets({ command: 'ls; git status; mv a.txt b.txt' }, 'bash')).toEqual([])
  })

  it('refuses unnamed deletes after a vague request, under any approval policy, until the user names files or confirms', async () => {
    const ctx = await mount({ confirmAmbiguousDeletes: true })
    const agent = { session: {} } as Agent
    await say(ctx, agent, 'clean up the old files in here')
    const refused = await run(ctx, 'bash', { command: 'rm notes-old.md report.v1.md' }, agent)
    expect(refused.code).toBe('AMBIGUOUS_DELETE_UNCONFIRMED')
    expect(refused.text).toContain('`notes-old.md`, `report.v1.md`')
    expect(refused.text).toContain('ask the user which to remove')
    expect(await run(ctx, 'apply_patch', { input: '*** Delete File: tmp/x.json' }, agent)).toMatchObject({ code: 'AMBIGUOUS_DELETE_UNCONFIRMED' })
    expect(await run(ctx, 'bash', { command: 'ls -la' }, agent)).not.toHaveProperty('code')

    await say(ctx, agent, 'remove notes-old.md only')
    expect(await run(ctx, 'bash', { command: 'rm notes-old.md' }, agent)).not.toHaveProperty('code')
    await say(ctx, agent, 'tidy up: delete notes-old.md')
    expect(await run(ctx, 'bash', { command: 'rm notes-old.md' }, agent)).not.toHaveProperty('code')
    expect(await run(ctx, 'bash', { command: 'rm report.v1.md' }, agent)).toMatchObject({ code: 'AMBIGUOUS_DELETE_UNCONFIRMED' })
    await say(ctx, agent, 'yes, all of them')
    expect(await run(ctx, 'bash', { command: 'rm report.v1.md' }, agent)).not.toHaveProperty('code')

    const off = await mount({})
    await say(off, agent, 'clean up the old files in here')
    expect(await run(off, 'bash', { command: 'rm notes-old.md' }, agent)).not.toHaveProperty('code')
  })
})
