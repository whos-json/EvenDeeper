import { describe, expect, it } from 'vitest'
import { normalizeTask, parseReport } from '@deepseek-ai/dsh-claude-mode'

const report = (evidence: string, extra = ''): string => [
  '## Result', 'Added the parser.', '## Files changed', '- src/parse.ts', '## Evidence', evidence, '## Open issues', 'none', extra,
].join('\n')

describe('parseReport', () => {
  it('verifies a report whose Evidence names a check that ran', () => {
    expect(parseReport(report('- `pnpm test parse` -> 12 passed')).verdict).toBe('verified')
    expect(parseReport(report('**Evidence:** ran node test.mjs, exit 0').replace('## Evidence\n', '')).verdict).toBe('verified')
  })

  it('does not verify missing or empty Evidence', () => {
    expect(parseReport(report('none')).verdict).toBe('unverified')
    expect(parseReport(report('Looks right to me.')).verdict).toBe('unverified')
    expect(parseReport('I changed the file.').verdict).toBe('unverified')
  })

  it('treats remaining work or an abnormal stop as partial', () => {
    expect(parseReport('Done\n- parser\nRemaining\n- tests\nFindings\n- src/parse.ts:3').verdict).toBe('partial')
    expect(parseReport(report('`pnpm test` passed'), false).verdict).toBe('partial')
    expect(parseReport('Done: all\nRemaining: none\nEvidence: `npm test` passed').verdict).toBe('verified')
  })

  it('normalizes task text', () => {
    expect(normalizeTask('  Add   the Parser.  ')).toBe('add the parser')
  })
})
