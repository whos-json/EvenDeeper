/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'
import { parseRule, ruleMatchesAny, ruleSubject } from '@deepseek-ai/dsh-tool-permission-rules'

describe('dsh-base bundle', () => {
  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const parsed = parseEntryYaml(readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'))
    expect(Array.isArray(parsed)).toBe(true)
    // The base layer is one insert list over the empty profile root.
    const rows = (parsed as { insert?: { id?: string; config?: Record<string, unknown>; disabled?: boolean }[] }[]).flatMap(
      patch => patch.insert ?? [],
    )
    expect(rows.length).toBeGreaterThan(50)
    expect(rows.some(row => row.id === 'agent-loop')).toBe(true)
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.disabled).toBeUndefined()
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.config?.['mode']).toEqual({
      __jsExpr: "process.env.DSH_TELEMETRY_MODE || 'FEEDBACK_ONLY'",
    })
    expect(rows.find(row => row.id === 'hmr')).toMatchObject({
      config: { root: [] },
    })
    expect(rows.filter(row => row.id === 'subagent-codex')).toHaveLength(0)
    expect(rows.filter(row => row.id === 'subagent-claude-code')).toHaveLength(0)
    expect(rows.find(row => row.id === 'web')?.config).toEqual({ fetchProvider: 'http' })
    expect(rows.find(row => row.id === 'web-deepseek-api')).toEqual({ id: 'web-deepseek-api', name: '@deepseek-ai/dsh-web-deepseek-api' })
    expect(rows.find(row => row.id === 'web-fetch-http')).toBeDefined()
    expect(rows.find(row => row.id === 'web-search-open')).toMatchObject({ name: '@deepseek-ai/dsh-web-search-open' })
    expect(rows.find(row => row.id === 'tool-reddit')).toMatchObject({ name: '@deepseek-ai/dsh-tool-reddit' })
    expect(rows.find(row => row.id === 'repo-map')).toMatchObject({ name: '@deepseek-ai/dsh-repo-map', config: { enabled: false } })
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-repo-map')
    expect(rows.find(row => row.id === 'web-search-deepseek')).toMatchObject({
      name: '@deepseek-ai/dsh-web-search-deepseek', config: { apiKeyEnv: 'DEEPSEEK_API_KEY' },
    })
    expect(rows.find(row => row.id === 'tool-web')?.config).toMatchObject({ fetch: true })
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-codex')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-claude-code')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-fetch-http')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-search-open')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-tool-reddit')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-deepseek-api')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-search-deepseek')
  })

  it('gates each shell stack by platform with a symmetric disabled expression', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    // Symmetric gating: each stack's executor and tool rows carry the same
    // platform fact, inverted between the bash and pwsh twins, so exactly one
    // shell stack owns the shared `ctx.shell` per host; Windows adds the
    // git-bash group's isolated stack. Evaluate with a platform-scoped context
    // (the `with` scope shadows the global `process`) so both outcomes pin on
    // every host.
    for (const [id, win32, linux] of [
      ['bash-sandbox', true, false],
      ['tool-bash', true, false],
      ['pwsh-sandbox', false, true],
      ['tool-pwsh', false, true],
      ['git-bash', false, true],
    ] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a !!js disabled expression`)
      expect(Boolean(evaluate({ process: { platform: 'win32' } }, expression)), `${id} on win32`).toBe(win32)
      expect(Boolean(evaluate({ process: { platform: 'linux' } }, expression)), `${id} on linux`).toBe(linux)
    }
    expect(rows.find(candidate => candidate.id === 'git-bash')).toMatchObject({
      name: 'cordis:group',
      isolate: { shell: true },
      config: [{ name: '@deepseek-ai/dsh-bash-sandbox' }, { name: '@deepseek-ai/dsh-tool-bash' }],
    })
    // The platform layer folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.yml'))).toBe(false)
  })

  it('ships ask rules for destructive and external commands in both shells', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const row = parsed.flatMap(patch => (patch as { insert?: Record<string, unknown>[] }).insert ?? [])
      .find(candidate => candidate.id === 'tool-permission-rules')
    const ask = ((row?.config as { ask?: string[] } | undefined)?.ask ?? []).map(parseRule)
    const asks = (tool: 'bash' | 'pwsh', command: string): boolean => {
      const subject = ruleSubject(tool, { command }, { kind: 'shell', syntax: tool, argument: 'command' }, undefined)
      return ask.some(rule => ruleMatchesAny(rule, subject))
    }
    for (const tool of ['bash', 'pwsh'] as const) {
      for (const command of ['git push origin main', 'git reset --hard HEAD~1', 'git clean -fdx', 'git checkout -- src', 'rm -rf build',
        'npm publish', 'pnpm publish --access public', 'gh pr merge 12', 'gh release create v1', 'docker push img', 'kubectl apply -f x.yml',
        'kubectl delete pod a', 'terraform apply', 'terraform destroy', 'git status && git push', 'git -C repo push', 'rm -f -r build']) {
        expect(asks(tool, command), `${tool}: ${command}`).toBe(true)
      }
      for (const command of ['git status', 'git checkout main', 'rm file.txt', 'npm test', 'gh pr view 12']) {
        expect(asks(tool, command), `${tool}: ${command}`).toBe(false)
      }
    }
    expect(asks('pwsh', 'Remove-Item build -Recurse -Force')).toBe(true)
    expect(asks('pwsh', 'remove-item -recurse build')).toBe(true)
    expect(asks('pwsh', 'Remove-Item a.txt')).toBe(false)
    expect(asks('pwsh', 'Remove-Item build -r')).toBe(true)
    expect(asks('pwsh', 'rm build -Force')).toBe(false)
  })
})
