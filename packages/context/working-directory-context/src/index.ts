/**
 * The Session working directory as required runtime context, plus an optional environment entry naming the
 * platform, OS version, shell tool and a git snapshot of that directory.
 * @module @deepseek-ai/dsh-working-directory-context
 */

import { execFile } from 'node:child_process'
import { release, version } from 'node:os'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tool-exec-host'
import type {} from '@deepseek-ai/dsh-tools'
import { WorkingDirectoryError } from '@deepseek-ai/dsh-working-directory'

/** Cordis plugin name. */
export const name = 'working-directory-context'
/** The prompt registry that carries the entry, and the owner of the directory it names. */
export const inject = ['systemPrompt', 'workingDirectory']

/** Runtime-context entry name. */
const CONTEXT = 'working-directory:current'
/** Optional runtime-context entry name for platform, shell and git facts. */
const ENVIRONMENT = 'working-directory:environment'
/** Shell tools whose presence names the shell, in preference order. */
const SHELL_TOOLS = ['bash', 'pwsh']
const COMMIT_SUBJECT_CHARS = 120

const run = promisify(execFile)

/** Environment entry policy. */
export interface Config {
  /** Add the optional environment entry (platform, OS version, shell tool, git snapshot); defaults to false. */
  environment?: boolean
  /** Milliseconds each git command may run before the snapshot reports git as unavailable; defaults to 3000. */
  gitTimeoutMs?: number
  /** Most `git status --short` lines the snapshot lists; later lines are counted, not listed. Defaults to 10. */
  gitStatusLines?: number
  /** Recent commit subjects the snapshot lists, newest first. Defaults to 5. */
  gitCommits?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  environment: z.boolean().default(false),
  gitTimeoutMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(3000),
  gitStatusLines: z.natural().default(10),
  gitCommits: z.natural().default(5),
})

/** Git snapshot limits. */
interface SnapshotLimits {
  readonly timeout: number
  readonly statusLines: number
  readonly commits: number
}

/**
 * Describe `directory`'s git state once, in Claude Code's gitStatus layout: current branch, main branch, a capped
 * `git status --short` listing and the most recent commit subjects.
 * @param directory - the directory to inspect.
 * @param limits - per-command timeout in milliseconds and listing caps.
 * @param signal - optional abort for every command.
 * @returns lines of text; a failed status reads as "not a git repository".
 */
async function gitSnapshot(directory: string, limits: SnapshotLimits, signal?: AbortSignal): Promise<string[]> {
  const git = async (...args: string[]): Promise<string> =>
    (await run('git', args, { cwd: directory, timeout: limits.timeout, signal, windowsHide: true })).stdout
  /** Run an optional query; a failure (no commits, no remote, no such branch) reads as empty output. */
  const optional = async (...args: string[]): Promise<string> => {
    try {
      return await git(...args)
    } catch (error: unknown) {
      signal?.throwIfAborted()
      void error // An optional fact is simply left out.
      return ''
    }
  }
  let status: string
  try {
    status = await git('status', '--short', '--branch')
  } catch (error: unknown) {
    signal?.throwIfAborted()
    void error // A missing git binary, a timeout and a non-repository all leave the model without git facts.
    return ['Is a git repository: no (or git is unavailable).']
  }
  const [head = '', ...entries] = status.split('\n').filter(entry => entry.trim().length > 0)
  const branch = head.replace(/^## (?:No commits yet on )?/, '').replace(/\.\.\..*$/, '')
  const remoteHead = (await optional('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')).trim().replace(/^origin\//, '')
  const main = remoteHead !== ''
    ? remoteHead
    : (await optional('branch', '--list', '--format=%(refname:short)', 'main', 'master')).split('\n').map(name => name.trim()).find(name => name !== '')
  const listed = entries.slice(0, limits.statusLines)
  const hidden = entries.length - listed.length
  const commits = limits.commits === 0
    ? []
    : (await optional('log', `-${limits.commits}`, '--format=%h %s')).split('\n').filter(entry => entry.length > 0)
      .map(entry => entry.slice(0, COMMIT_SUBJECT_CHARS))
  return [
    'Is a git repository: yes.',
    'Git snapshot at session start (not updated as you work):',
    `Current branch: ${branch}`,
    ...main === undefined ? [] : [`Main branch: ${main}`],
    entries.length === 0 ? 'Status: clean' : 'Status:',
    ...listed,
    ...hidden > 0 ? [`... and ${hidden} more`] : [],
    ...commits.length === 0 ? ['Recent commits: none'] : ['Recent commits:', ...commits],
  ]
}

/**
 * Register the required runtime-context entry `Current working directory: <JSON-quoted path>.` and the outermost
 * prompt-assembly listener that keeps it current. The path is the Session's directory or, while `ctx.toolExecHosts`
 * reports that the model cannot switch hosts, the directory of the execution host the Session selected, which is then
 * the Agent's only machine. Before each assembly for an Agent, the listener validates the Session's directory through
 * `ctx.workingDirectory.ensure`, which may commit a recovery; after the other listeners, it restores the entry with
 * literal text, so a transform cannot remove or replace it.
 * With `config.environment`, it also registers the optional `working-directory:environment` entry, computed once per
 * Session directory so the snapshot stays stable across steps; it is omitted while an execution host is selected.
 * @param ctx - plugin context; its disposal removes both registrations and fails an assembly in progress with
 *   `WorkingDirectoryError` `WORKING_DIRECTORY_UNAVAILABLE`.
 * @param config - environment entry policy.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const lifecycle = new AbortController()
  ctx.effect(() => () => {
    lifecycle.abort(new WorkingDirectoryError('working-directory context disposed', 'WORKING_DIRECTORY_UNAVAILABLE'))
  })
  const text = (agent: Agent): string => {
    let directory = ctx.workingDirectory.get(agent.session)
    // While the model cannot switch hosts, a selected execution host is the Agent's only machine.
    if (ctx.get('toolExecHosts')?.allowHostSwitch === false) directory = ctx.workingDirectory.host(agent.session)?.cwd ?? directory
    return `Current working directory: ${JSON.stringify(directory)}.`
  }
  ctx.systemPrompt.context({
    name: CONTEXT,
    order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
    required: true,
    interpolate: false,
    text: ({ agent }) => agent === undefined ? '' : text(agent),
  })
  const environments = new WeakMap<Session, { directory: string; text: string | undefined; pending: Promise<string> }>()
  if (config.environment ?? false) {
    ctx.systemPrompt.context({
      name: ENVIRONMENT,
      order: ctx.systemPrompt.getContextOrder('ENVIRONMENT'),
      interpolate: false,
      text: ({ agent }) => agent === undefined ? '' : environments.get(agent.session)?.text ?? '',
    })
  }
  const ensureEnvironment = async (agent: Agent, signal: AbortSignal | undefined): Promise<void> => {
    // shortcut: git and platform describe this process's machine, so a selected execution host gets no entry.
    if (!(config.environment ?? false) || ctx.workingDirectory.host(agent.session) !== undefined) return
    const directory = ctx.workingDirectory.get(agent.session)
    let entry = environments.get(agent.session)
    if (entry === undefined || entry.directory !== directory) {
      const shell = SHELL_TOOLS.find(tool => ctx.get('tools')?.get(tool, agent) !== undefined)
      const created = {
        directory,
        text: undefined as string | undefined,
        pending: gitSnapshot(directory, {
          timeout: config.gitTimeoutMs ?? 3000,
          statusLines: config.gitStatusLines ?? 10,
          commits: config.gitCommits ?? 5,
        }, signal).then(git => [
          [`Platform: ${process.platform}.`, `OS version: ${version()} ${release()}.`, ...shell === undefined ? [] : [`Shell tool: ${shell}.`]].join(' '),
          ...git,
        ].join('\n')),
      }
      created.pending.then(text => { created.text = text }, (error: unknown) => {
        // An aborted snapshot is retried by the next assembly.
        void error
        if (environments.get(agent.session) === created) environments.delete(agent.session)
      })
      environments.set(agent.session, created)
      entry = created
    }
    await entry.pending
  }
  ctx.on('system-prompt/assemble', async (_assembly, { agent, signal }, next) => {
    if (agent === undefined) return next()
    await ctx.workingDirectory.ensure(agent, signal)
    await ensureEnvironment(agent, signal)
    const assembly = await next()
    lifecycle.signal.throwIfAborted()
    const entry = assembly.contexts.find(candidate => candidate.name === CONTEXT)
    if (entry === undefined) assembly.contexts.unshift({ name: CONTEXT, text: text(agent), interpolate: false })
    else {
      entry.text = text(agent)
      entry.interpolate = false
    }
    // Provider text was captured before the snapshot finished; fill it in for this first assembly. An instance
    // without the entry leaves it alone, so an agent preset can turn it on over a deployment that has it off.
    const environment = assembly.contexts.find(candidate => candidate.name === ENVIRONMENT)
    if (environment !== undefined && (config.environment ?? false)) environment.text = environments.get(agent.session)?.text ?? ''
    return assembly
  }, { prepend: true })
}
