/**
 * Claude Code invocation-time expansion of a user-invoked skill or custom command body: argument placeholders,
 * `!`command`` pre-execution and `@file` inclusion. Commands and file reads run through a caller-supplied tool
 * runner, so they take the normal tool pipeline, permission rules and approval included.
 * @module @deepseek-ai/dsh-tool-skill/invocation
 */

/** Skill sources whose files are written for Claude Code and get `!`command`` and `@file` expansion. */
export const CLAUDE_EXPANSION_SOURCES: ReadonlySet<string> = new Set([
  'project-claude', 'project-claude-commands', 'user-claude', 'user-claude-commands',
])

/** Runs one tool call through the tool pipeline and returns its model-facing text and whether it failed. */
export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<{ readonly text: string; readonly isError: boolean }>

/**
 * Split an argument string the way Claude Code splits `$ARGUMENTS` into positional values: on whitespace, with
 * single or double quotes grouping words.
 * @param args - the text after the command name.
 * @returns the positional values without their quotes.
 */
export function splitArguments(args: string): string[] {
  const values: string[] = []
  for (const match of args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) values.push(match[1] ?? match[2] ?? match[3] ?? '')
  return values
}

const PLACEHOLDER = /\$ARGUMENTS\[(\d+)\]|\$ARGUMENTS\b|\$(\d+)/g

/**
 * Substitute argument placeholders: `$ARGUMENTS` is the whole argument text, `$ARGUMENTS[N]` the 0-based Nth value,
 * and `$N` the 1-based Nth value, as Claude Code commands use `$1` for the first. A missing value becomes empty. A body
 * without any placeholder gets `ARGUMENTS: <text>` appended when arguments were given, as Claude Code does.
 * @param content - the skill or command body.
 * @param args - the text after the command name, trimmed.
 * @returns the body with placeholders replaced.
 */
export function substituteArguments(content: string, args: string): string {
  const values = splitArguments(args)
  let used = false
  const replaced = content.replace(PLACEHOLDER, (_match, indexed: string | undefined, positional: string | undefined) => {
    used = true
    if (indexed !== undefined) return values[Number(indexed)] ?? ''
    if (positional !== undefined) return values[Number(positional) - 1] ?? ''
    return args
  })
  if (used || args.length === 0) return replaced
  return `${replaced}\n\nARGUMENTS: ${args}`
}

/** Whether a line opens or closes a fenced code block. */
function isFence(line: string): boolean {
  return /^\s*(```|~~~)/.test(line)
}

/** One prose token: a `!`command``, an inline code span kept literal, or an `@path` reference after whitespace. */
const TOKEN = /!`([^`\n]+)`|`[^`]*`|(^|\s)@([^\s`]+)/g

/**
 * Expand `!`command`` and `@file` in a Claude Code skill or command body in one pass over the original text, so
 * neither a command's output nor an included file is expanded again. Each `!`command`` outside a fenced block runs
 * through `shellTool` and is replaced by its output; a failed or refused command is replaced by the tool's error text.
 * Each `@path` token outside code, at the start of a line or after whitespace, is read through the `read` tool and
 * replaced by the file's contents; a failed read leaves the token as written.
 * @param content - the body after argument substitution.
 * @param run - executes one tool call through the tool pipeline.
 * @param shellTool - the shell tool name commands run through (`bash`, else `pwsh`).
 * @returns the expanded body.
 */
export async function expandClaudeBody(content: string, run: ToolRunner, shellTool: string): Promise<string> {
  const out: string[] = []
  let fenced = false
  for (const line of content.split('\n')) {
    if (isFence(line)) fenced = !fenced
    if (fenced || isFence(line) || !/!`|@/.test(line)) {
      out.push(line)
      continue
    }
    let expanded = ''
    let last = 0
    for (const match of line.matchAll(TOKEN)) {
      const [whole, command, lead, reference] = match
      if (command !== undefined) {
        const result = await run(shellTool, { command, description: 'Run a custom command\'s inline shell step' })
        expanded += line.slice(last, match.index) + result.text.trim()
        last = match.index + whole.length
      } else if (reference !== undefined) {
        const path = reference.replace(/[.,;:!?)]+$/, '')
        const result = await run('read', { file_path: path })
        const start = match.index + (lead ?? '').length
        expanded += line.slice(last, start) + (result.isError ? `@${path}` : `<file path=${JSON.stringify(path)}>\n${result.text}\n</file>`)
        last = start + 1 + path.length
      }
    }
    out.push(expanded + line.slice(last))
  }
  return out.join('\n')
}
