import { describe, expect, it } from 'vitest'
import { briefProblem, Config, digestReport, TurnBudget } from '@deepseek-ai/dsh-claude-mode'
import type { LeanLimits } from '@deepseek-ai/dsh-claude-mode'

const off: LeanLimits = { exploreBudget: 0, escalateSteps: 0, escalateFiles: 0 }

describe('lean-coordinator checks', () => {
  it('are all off by default', () => {
    const config = Config({} as Config)
    const { exploreBudget, briefMinChars, escalateSteps, escalateFiles, reportMaxChars } = config
    expect([exploreBudget, briefMinChars, escalateSteps, escalateFiles, reportMaxChars]).toEqual([0, 0, 0, 0, 0])
    const turn = new TurnBudget(off)
    turn.start('coordinate')
    for (let i = 0; i < 50; i++) expect(turn.explore('agent')).toBeUndefined()
    turn.start('direct')
    for (let i = 0; i < 10; i++) turn.edited(`/p/${i}.ts`)
    for (let i = 0; i < 100; i++) expect(turn.step('agent')).toBeUndefined()
    expect(briefProblem('fix it', 0, false)).toBeUndefined()
  })

  it('refuses root exploration past the budget on the coordinate route until a delegation', () => {
    const turn = new TurnBudget({ ...off, exploreBudget: 4 })
    turn.start('coordinate')
    for (let i = 0; i < 4; i++) expect(turn.explore('agent')).toBeUndefined()
    expect(turn.explore('agent')).toBe('You made 4 read, grep or glob calls on this coordinate request without delegating, so further exploration here is refused to keep this conversation lean. '
      + 'Delegate `agent` with subagent_type explore and one precise question: what to find, where to look and what to report. '
      + 'Its findings come back as a report, never as raw tool output. Delegating resets this budget.')
    turn.delegated()
    expect(turn.explore('agent')).toBeUndefined()
    turn.start('direct')
    for (let i = 0; i < 10; i++) expect(turn.explore('agent')).toBeUndefined()
  })

  it('suggests coordinating once when a direct request passes the step limit', () => {
    const turn = new TurnBudget({ ...off, escalateSteps: 3 })
    turn.start('direct')
    for (let i = 0; i < 3; i++) expect(turn.step('agent')).toBeUndefined()
    expect(turn.step('agent')).toBe('<system-reminder>\nThis request was routed direct, but it has taken 3 steps and edited 0 files, so it is larger than a small change. '
      + 'Consider switching to coordinate: call todo_write with the remaining steps, then give each step to `agent` with subagent_type worker and a full brief. '
      + 'This notice is shown once per request.\n</system-reminder>')
    expect(turn.step('agent')).toBeUndefined()
    turn.start('direct')
    for (let i = 0; i < 3; i++) expect(turn.step('agent')).toBeUndefined()
    expect(turn.step('agent')).toMatch(/routed direct/)
  })

  it('suggests coordinating when a direct request edits the file limit', () => {
    const turn = new TurnBudget({ ...off, escalateFiles: 2 })
    turn.start('direct')
    turn.edited('/p/a.ts')
    turn.edited('/p/a.ts')
    expect(turn.step('agent')).toBeUndefined()
    turn.edited('/p/b.ts')
    expect(turn.step('agent')).toMatch(/edited 2 files/)
    const coordinate = new TurnBudget({ ...off, escalateFiles: 1 })
    coordinate.start('coordinate')
    coordinate.edited('/p/a.ts')
    expect(coordinate.step('agent')).toBeUndefined()
  })

  it('refuses a short worker brief with the checklist', () => {
    expect(briefProblem('Fix the cart total.', 200, true)).toBe([
      'This worker brief is 19 characters. A worker sees nothing of this conversation, so rewrite the prompt (at least 200 characters) to cover:',
      '1. Goal: the outcome, in one or two sentences.',
      '2. Files or area: the paths or modules to change and to read first.',
      '3. Constraints: what must not change, such as tests, public APIs or style.',
      '4. Done criteria: the observable result that means finished.',
      '5. Verify: the exact command to run and what passing looks like.',
      'The ledger plan and notes are attached automatically; do not repeat them.',
    ].join('\n'))
    expect(briefProblem('Fix it.', 200, false)).not.toMatch(/ledger/)
    expect(briefProblem('x'.repeat(200), 200, false)).toBeUndefined()
  })

  it('digests a long report keeping every section', () => {
    const report = ['Background subagent w1 finished.', 'Its closing message:', 'Result: done', `Files changed: ${'src/a.ts '.repeat(400)}`, 'Evidence: `npm test` -> 9 passed', 'Open issues: none'].join('\n')
    const digest = digestReport(report, 600)
    expect(digest.length).toBeLessThanOrEqual(600)
    expect(digest).toMatch(/^Background subagent w1 finished\./)
    expect(digest).toContain('Evidence: `npm test` -> 9 passed')
    expect(digest).toContain('Open issues: none')
    expect(digest).toMatch(/Files changed: src\/a\.ts.* \[…\]\n/)
    expect(digestReport('short', 600)).toBe('short')
  })
})
