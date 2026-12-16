import { describe, expect, it } from 'vitest'
import { CoordinatorLedger, parseReport, settlementNotice } from '@deepseek-ai/dsh-claude-mode'
import type { CoordinatorLimits } from '@deepseek-ai/dsh-claude-mode'

const limits: CoordinatorLimits = {
  maxParallelWorkers: 3, maxRedelegations: 1, noProgressGuard: false, roundBudget: 0, finalizer: false, verifier: false,
}
const verified = parseReport('Result: done\nFiles changed: a.ts\nEvidence: `pnpm test a` -> 3 passed\nOpen issues: none')
const unverified = parseReport('Result: done\nFiles changed: a.ts\nEvidence: none\nOpen issues: none')
const partial = parseReport('Done: half\nRemaining: tests\nFindings: a.ts:3')

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return (error as { code?: string }).code
  }
  return undefined
}

describe('CoordinatorLedger', () => {
  it('rejects completing a delegated item without evidence', () => {
    const ledger = new CoordinatorLedger(limits)
    ledger.admit('Add parser', true)
    expect(ledger.completionProblem('Add parser')).toMatch(/still running/)
    ledger.settle('Add parser', true, unverified)
    expect(ledger.completionProblem('add parser.')).toMatch(/no Evidence/)
    ledger.recordCheck(true, '')
    expect(ledger.completionProblem('Add parser')).toBeUndefined()
    expect(ledger.completionProblem('Never delegated')).toBeUndefined()
  })

  it('allows completion after a verified report', () => {
    const ledger = new CoordinatorLedger(limits)
    ledger.admit('Add parser', true)
    ledger.settle('Add parser', true, verified)
    expect(ledger.completionProblem('Add parser')).toBeUndefined()
    expect(ledger.drain().map(item => item.verdict)).toEqual(['verified'])
    expect(ledger.drain()).toEqual([])
  })

  it('caps parallel workers but not read-only agents', () => {
    const ledger = new CoordinatorLedger({ ...limits, maxParallelWorkers: 2 })
    ledger.admit('a', true)
    ledger.admit('b', true)
    expect(codeOf(() => ledger.admit('c', true))).toBe('PARALLEL_LIMIT')
    expect(codeOf(() => ledger.admit('look around', false))).toBeUndefined()
    ledger.settle('a', true, verified)
    expect(codeOf(() => ledger.admit('c', true))).toBeUndefined()
    expect(codeOf(() => ledger.admit('b', false))).toBe('PARALLEL_LIMIT')
  })

  it('re-delegates a partial item once, then escalates', () => {
    const ledger = new CoordinatorLedger(limits)
    ledger.admit('Add parser', true)
    ledger.settle('Add parser', true, partial)
    expect(ledger.completionProblem('Add parser')).toMatch(/partial/)
    ledger.admit('Add parser', true)
    ledger.settle('Add parser', true, partial)
    expect(codeOf(() => ledger.admit('Add parser', true))).toBe('REDELEGATION_LIMIT')
    expect(settlementNotice(ledger.drain(), 1)).toMatch(/partial again after 2 attempts/)
  })

  it('stops a task repeated without new evidence when the guard is on', () => {
    const ledger = new CoordinatorLedger({ ...limits, noProgressGuard: true })
    for (let i = 0; i < 2; i++) {
      ledger.admit('fix it', true)
      ledger.settle('fix it', true, unverified)
    }
    expect(codeOf(() => ledger.admit('Fix it', true))).toBe('NO_PROGRESS')
    expect(codeOf(() => new CoordinatorLedger(limits).admit('fix it', true))).toBeUndefined()
  })

  it('spends the round budget, then allows one finalizer', () => {
    const ledger = new CoordinatorLedger({ ...limits, roundBudget: 2, finalizer: true })
    expect(ledger.admit('a', false)).toBe('normal')
    expect(ledger.admit('b', false)).toBe('normal')
    expect(ledger.admit('c', false)).toBe('finalizer')
    expect(codeOf(() => ledger.admit('d', false))).toBe('ROUND_BUDGET')
    expect(codeOf(() => new CoordinatorLedger({ ...limits, roundBudget: 1 }).admit('a', false))).toBeUndefined()
  })

  it('requires a passing coordinator rerun under the verifier', () => {
    const ledger = new CoordinatorLedger({ ...limits, verifier: true })
    ledger.admit('a', true)
    ledger.settle('a', true, verified)
    expect(ledger.completionProblem('a')).toMatch(/Rerun the check/)
    ledger.recordCheck(false, '1 test failed: parse.spec.ts')
    expect(ledger.completionProblem('a')).toMatch(/failed: 1 test failed/)
    ledger.recordCheck(true, '')
    expect(ledger.completionProblem('a')).toBeUndefined()
  })
})
