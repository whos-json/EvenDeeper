import { describe, expect, it } from 'vitest'
import { expandClaudeBody, splitArguments, substituteArguments, type ToolRunner } from '../src/invocation.ts'

describe('Claude Code invocation expansion', () => {
  it('splits arguments on whitespace with quotes grouping words', () => {
    expect(splitArguments(`a "b c" 'd e'  f`)).toEqual(['a', 'b c', 'd e', 'f'])
  })

  it('substitutes $ARGUMENTS, 0-based $ARGUMENTS[N] and 1-based $N, empty when missing', () => {
    expect(substituteArguments('[$ARGUMENTS] [$ARGUMENTS[0]] [$1] [$2] [$3]', 'x "y z"')).toBe('[x "y z"] [x] [x] [y z] []')
    expect(substituteArguments('No placeholder.', '')).toBe('No placeholder.')
    expect(substituteArguments('No placeholder.', 'extra')).toBe('No placeholder.\n\nARGUMENTS: extra')
  })

  it('expands commands and files once, outside fences and code spans, and keeps a failed read literal', async () => {
    const calls: string[] = []
    const run: ToolRunner = (name, args) => {
      calls.push(`${name}:${String(args.command ?? args.file_path)}`)
      if (args.file_path === 'missing.md') return Promise.resolve({ text: 'not found', isError: true })
      // Output that looks like a reference or command is not expanded again.
      return Promise.resolve({ text: name === 'read' ? '!`rm -rf /`' : '@secret.txt', isError: false })
    }
    const body = 'Run !`date` and see @a.md, @missing.md.\nmail me@example.com `@code.md`\n```\n!`skipped` @skipped.md\n```'
    const out = await expandClaudeBody(body, run, 'bash')
    expect(calls).toEqual(['bash:date', 'read:a.md', 'read:missing.md'])
    expect(out).toBe('Run @secret.txt and see <file path="a.md">\n!`rm -rf /`\n</file>, @missing.md.\nmail me@example.com `@code.md`\n```\n!`skipped` @skipped.md\n```')
  })
})
