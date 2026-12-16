/**
 * Deny, ask, and allow permission rules evaluated on every tool call before it
 * runs, plus a router-enforced read-only mode for plan mode or read-only agent
 * scopes. Deny rules and read-only refusals are registered as monotonic
 * `ctx.tools.guard()` checks, so no `tools/pre-execute` listener can turn them
 * back into permission; ask rules and shell screening join the
 * `tools/pre-execute` waterfall. Rule syntax and semantics live in the README.
 * @module @deepseek-ai/dsh-tool-permission-rules
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolve } from 'node:path'
import type {} from '@deepseek-ai/dsh-plan-mode'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { PreToolDecision, ToolExecution, ToolGuardDenial } from '@deepseek-ai/dsh-tools'
import { TOOL_PERMISSION_RULES_ERROR_NAME } from './error.ts'
import type { ToolPermissionRulesErrorCode } from './error.ts'
import { matchAllow, parseRule, ruleMatchesAny, ruleSubject } from './rules.ts'
import type { PermissionRule, RuleSubject, ToolArgumentKind } from './rules.ts'
import type { ShellSyntax } from './shell.ts'
import { DEFAULT_PROJECT_SETTINGS_FILES, projectKey, projectRoot, SettingsRuleCache } from './settings.ts'
import type { SettingsRuleSet } from './settings.ts'

export { ToolPermissionRulesError, TOOL_PERMISSION_RULES_ERROR_NAME, type ToolPermissionRulesErrorCode } from './error.ts'
export { parseRule, matchAllow, ruleMatchesAny, ruleSubject, type PermissionRule, type RuleSubject, type ToolArgumentKind, type AllowMatch } from './rules.ts'
export { screenShellCommand, type ShellScreening, type ShellSyntax } from './shell.ts'
export { DEFAULT_PROJECT_SETTINGS_FILES } from './settings.ts'

export const name = 'tool-permission-rules'

/** When read-only mode applies to calls in the plugin's scope. */
export type ReadOnlyWhen = 'never' | 'plan-mode' | 'always'

/** Plugin config; every rule string is parsed at load and a malformed one fails the plugin. */
export interface Config {
  /** Rules whose match refuses the call. A shell rule matches when any simple command, including nested ones, fits. */
  deny?: string[]
  /** Rules whose match requires approval through `ctx.approval` before the call runs. */
  ask?: string[]
  /**
   * Rules that admit a call without the `unmatched` decision. A shell call is admitted only when every
   * top-level simple command fits an allow rule on its own and it has no unsafe construct; otherwise
   * a call that some allow rule partly matched asks.
   */
  allow?: string[]
  /** Decision for a call no rule matched: `pass` leaves it to the rest of the pipeline, `ask` requires approval. */
  unmatched?: 'pass' | 'ask'
  /**
   * User-level Claude Code style settings file whose `permissions.allow`, `.deny` and `.ask` rules are
   * added to the configured ones, with Claude Code tool names (`Bash`, `Edit`, …) renamed to EvenDeeper's.
   * A missing file adds nothing; an unusable file or malformed rule is logged and adds nothing. The file
   * is re-read when it changes. Its top-level `trustedProjects` lists the project roots whose project
   * allow rules apply.
   */
  settingsPath?: string
  /**
   * Project settings files, relative to the calling Session's project root (the nearest ancestor of its
   * directory holding `.git`, else the directory itself), read like `settingsPath` for each call and
   * re-read when they change. Every layer only adds rules: deny from any layer refuses, then ask, then
   * allow, so a project file cannot lift a user or configured deny or ask rule. Project allow rules
   * apply only when the project root is listed in the user file's top-level `trustedProjects`; a
   * `trustedProjects` list in a project file is ignored. `[]` turns project settings off.
   */
  projectSettingsFiles?: string[]
  /** Tool name → shell grammar for tools whose `command` argument is a shell command. */
  shellTools?: Record<string, ShellSyntax>
  /** Tool name → argument holding the path that path specifiers such as `Edit(src/**)` match. */
  pathTools?: Record<string, string>
  /** Read-only mode: while it applies, only calls an allow rule here admits run; every other call is refused. */
  readOnly?: {
    /** `plan-mode` applies while the calling agent's plan mode is active; `always` applies to every call in scope. */
    when?: ReadOnlyWhen
    /** Rules, in the same syntax and shell semantics as `allow`, naming what read-only mode admits. */
    allow?: string[]
  }
}

/** Calls read-only mode admits by default: reads, searches, read-only inspection commands, and the plan exit. */
export const DEFAULT_READ_ONLY_ALLOW: readonly string[] = [
  'read', 'read_image', 'glob', 'grep', 'lsp', 'web_fetch', 'web_search', 'web_research', 'job_list', 'job_output', 'skill',
  'exit_plan_mode', 'ask_user_question',
  ...['ls', 'cat', 'head', 'tail', 'wc', 'pwd', 'echo', 'which', 'type', 'file', 'stat', 'du', 'df', 'grep', 'diff', 'cmp', 'basename', 'dirname', 'realpath',
    'git status', 'git log', 'git diff', 'git show', 'git blame', 'git ls-files', 'git rev-parse', 'git branch --show-current', 'git remote -v']
    .map(command => `bash(${command}:*)`),
  ...['Get-ChildItem', 'Get-Content', 'Select-String', 'Get-Location', 'Get-Item', 'Test-Path', 'Resolve-Path', 'Get-Command', 'Measure-Object',
    'ls', 'dir', 'cat', 'pwd', 'gci', 'gc', 'sls',
    'git status', 'git log', 'git diff', 'git show', 'git blame', 'git ls-files', 'git rev-parse', 'git branch --show-current', 'git remote -v']
    .map(command => `pwsh(${command}:*)`),
]

export const Config: z<Config> = z.object({
  deny: z.array(z.string()).default([]),
  ask: z.array(z.string()).default([]),
  allow: z.array(z.string()).default([]),
  unmatched: z.union([z.const('pass'), z.const('ask')]).default('pass'),
  settingsPath: z.string(),
  projectSettingsFiles: z.array(z.string()).default([...DEFAULT_PROJECT_SETTINGS_FILES]),
  shellTools: z.dict(z.union([z.const('bash'), z.const('pwsh')])).default({ bash: 'bash', pwsh: 'pwsh' }),
  pathTools: z.dict(z.string()).default({ read: 'file_path', edit: 'file_path', write: 'file_path', str_replace_editor: 'path', glob: 'path', grep: 'path' }),
  readOnly: z.object({
    when: z.union([z.const('never'), z.const('plan-mode'), z.const('always')]).default('never'),
    allow: z.array(z.string()).default([...DEFAULT_READ_ONLY_ALLOW]),
  }).default({ when: 'never', allow: [...DEFAULT_READ_ONLY_ALLOW] }),
})

export const inject = ['tools']

/** Deny, ask, and allow rules in force for one call. */
interface RuleLists {
  readonly deny: readonly PermissionRule[]
  readonly ask: readonly PermissionRule[]
  readonly allow: readonly PermissionRule[]
}

/** A rule-pipeline verdict before downstream policy is consulted. */
type Verdict =
  | { readonly kind: 'deny'; readonly denial: ToolGuardDenial }
  | { readonly kind: 'ask'; readonly reason: string }
  | { readonly kind: 'pass' }

/** Build a structured denial. */
function denial(reason: string, code: ToolPermissionRulesErrorCode): ToolGuardDenial {
  return { reason, info: { name: TOOL_PERMISSION_RULES_ERROR_NAME, code } }
}

/** Describe why a shell call did not fully match the allow rules that partly matched it. */
function allowGap(match: ReturnType<typeof matchAllow>): string | undefined {
  switch (match.kind) {
    case 'unsafe': return `it contains ${match.constructs.join(', ')}`
    case 'partial': return `these commands match no allow rule: ${match.unmatched.map(c => `\`${c}\``).join(', ')}`
    case 'allowed':
    case 'none': return undefined
  }
}

/**
 * Mount the rule pipeline in the plugin's scope.
 * @param ctx - plugin context; a scoped (agent) context limits the rules to that agent's calls.
 * @param config - validated rule configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const parse = (rules: readonly string[] | undefined): PermissionRule[] => (rules ?? []).map(parseRule)
  const configured = { deny: parse(config.deny), ask: parse(config.ask), allow: parse(config.allow) }
  const settings = new SettingsRuleCache(message => ctx.logger.warn(`tool-permission-rules: ${message}`))
  const projectFiles = config.projectSettingsFiles ?? DEFAULT_PROJECT_SETTINGS_FILES
  // shortcut: a directory's project root is resolved once, so a repository created mid-session is not seen; key on the root's mtime if that matters.
  const roots = new Map<string, { readonly path: string; readonly key: string }>()
  const readOnlyAllow = parse(config.readOnly?.allow ?? DEFAULT_READ_ONLY_ALLOW)
  const readOnlyWhen = config.readOnly?.when ?? 'never'
  const unmatched = config.unmatched ?? 'pass'
  const shellTools = new Map(Object.entries(config.shellTools ?? {}).map(([tool, syntax]) => [tool.toLowerCase(), syntax]))
  const pathTools = new Map(Object.entries(config.pathTools ?? {}).map(([tool, argument]) => [tool.toLowerCase(), argument]))

  const argumentKind = (tool: string): ToolArgumentKind | undefined => {
    const syntax = shellTools.get(tool)
    if (syntax !== undefined) return { kind: 'shell', syntax, argument: 'command' }
    const argument = pathTools.get(tool)
    return argument === undefined ? undefined : { kind: 'path', argument }
  }

  /** One call's subject and the rules in force for it: configured, user settings, then project settings. */
  const prepare = (exec: Readonly<ToolExecution>): { subject: RuleSubject; rules: RuleLists } => {
    const tool = exec.name.toLowerCase()
    const cwd = exec.agent === undefined ? undefined : ctx.get('workingDirectory')?.get(exec.agent.session)
    const empty: SettingsRuleSet = { allow: [], deny: [], ask: [], trustedProjects: new Set() }
    const user = config.settingsPath === undefined ? empty : settings.read(config.settingsPath)
    const project: SettingsRuleSet[] = []
    let trusted = false
    if (cwd !== undefined && projectFiles.length > 0) {
      let root = roots.get(cwd)
      if (root === undefined) {
        const path = projectRoot(cwd)
        roots.set(cwd, root = { path, key: projectKey(path) })
      }
      trusted = user.trustedProjects.has(root.key)
      const userFile = config.settingsPath === undefined ? undefined : resolve(config.settingsPath)
      for (const file of projectFiles) if (resolve(root.path, file) !== userFile) project.push(settings.read(resolve(root.path, file)))
    }
    // Project files only restrict until the user trusts the project: their allow rules need trust.
    const rules = {
      deny: [...configured.deny, ...user.deny, ...project.flatMap(layer => layer.deny)],
      ask: [...configured.ask, ...user.ask, ...project.flatMap(layer => layer.ask)],
      allow: [...configured.allow, ...user.allow, ...trusted ? project.flatMap(layer => layer.allow) : []],
    }
    return { subject: ruleSubject(tool, exec.arguments, argumentKind(tool), cwd), rules }
  }

  const readOnlyLabel = (exec: Readonly<ToolExecution>): string | undefined => {
    if (readOnlyWhen === 'always') return 'read-only mode'
    if (readOnlyWhen === 'plan-mode' && exec.agent !== undefined && ctx.get('planMode')?.get(exec.agent).active === true) return 'plan mode'
    return undefined
  }

  /** Deny rules and read-only refusals: the checks no listener may override. */
  const refuse = (exec: Readonly<ToolExecution>, subject: RuleSubject, rules: RuleLists): ToolGuardDenial | undefined => {
    const denied = rules.deny.find(rule => ruleMatchesAny(rule, subject))
    if (denied !== undefined) {
      return denial(`Permission rule "${denied.source}" denies this \`${exec.name}\` call. Do not retry it; choose another approach or ask the user to change the rule.`, 'PERMISSION_RULE_DENIED')
    }
    const mode = readOnlyLabel(exec)
    if (mode === undefined) return undefined
    const match = matchAllow(readOnlyAllow, subject)
    if (match.kind === 'allowed') return undefined
    const gap = allowGap(match)
    return denial(
      `${mode === 'plan mode' ? 'Plan mode' : 'Read-only mode'} is read-only: \`${exec.name}\` was refused${gap === undefined ? ' because it can modify files or state' : ` because ${gap}`}. `
      + 'Use read, search, and read-only inspection commands only'
      + (mode === 'plan mode' ? '; present the plan with exit_plan_mode before making changes.' : '.'),
      'READ_ONLY_MODE_DENIED',
    )
  }

  const evaluate = (exec: Readonly<ToolExecution>): Verdict => {
    const { subject, rules } = prepare(exec)
    const refused = refuse(exec, subject, rules)
    if (refused !== undefined) return { kind: 'deny', denial: refused }
    const asked = rules.ask.find(rule => ruleMatchesAny(rule, subject))
    if (asked !== undefined) return { kind: 'ask', reason: `Permission rule "${asked.source}" requires approval for this \`${exec.name}\` call.` }
    const match = matchAllow(rules.allow, subject)
    if (match.kind === 'allowed') return { kind: 'pass' }
    const gap = allowGap(match)
    if (gap !== undefined) return { kind: 'ask', reason: `This \`${exec.name}\` call requires approval: an allow rule matches part of it, but ${gap}.` }
    return unmatched === 'ask' ? { kind: 'ask', reason: `No allow rule matches this \`${exec.name}\` call.` } : { kind: 'pass' }
  }

  /**
   * How an ask resolves when the Session's approval policy is `never`: under `danger-full-access` it
   * passes, as Claude Code's bypass mode skips prompts; otherwise it is refused with a hint to report
   * instead. `undefined` leaves the ask to the approval service.
   */
  const unattended = (exec: Readonly<ToolExecution>, reason: string, downstream: PreToolDecision): PreToolDecision | undefined => {
    const session = exec.agent?.session
    if (session === undefined || ctx.get('approval')?.effectivePolicy(session) !== 'never') return undefined
    const sandbox = ctx.get('sandboxPolicy')
    if (sandbox !== undefined && (sandbox.overrideOf(session) ?? sandbox.defaultMode) === 'danger-full-access') return downstream
    const refused = denial(`${reason} Approval prompts are off in this session, so this action needs the user's approval: do not run it or work around it; report what you would run and stop.`, 'PERMISSION_APPROVAL_REQUIRED')
    return { kind: 'deny', reason: refused.reason, ...refused.info === undefined ? {} : { info: refused.info } }
  }

  ctx.tools.guard((exec) => {
    const { subject, rules } = prepare(exec)
    return refuse(exec, subject, rules)
  })

  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const verdict = evaluate(exec)
    // Denying here as well as in the guard keeps an approval prompt from preceding a certain refusal.
    if (verdict.kind === 'deny') return { kind: 'deny', reason: verdict.denial.reason, ...verdict.denial.info === undefined ? {} : { info: verdict.denial.info } }
    const downstream = await next()
    if (verdict.kind !== 'ask' || downstream.kind !== 'allow') return downstream
    return unattended(exec, verdict.reason, downstream) ?? { kind: 'ask', reason: verdict.reason }
  })
}
