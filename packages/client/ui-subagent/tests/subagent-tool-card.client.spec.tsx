// @vitest-environment jsdom
/** Inline delegation card: links the call to its child through the parent catalog and shows the child's live step. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SubagentToolCard, findCatalogEntry, type SubagentToolCardProps } from '../src/client/SubagentToolCard.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const sid = (id: string) => id as SessionId
const t = makeTranslate(en) as SubagentToolCardProps['t']
const args = (values: Record<string, string>) => ({ text: (key: string) => values[key] })

function list(child?: Partial<SessionSummary>): SessionListState {
  const summaries = child === undefined ? [] : [{ id: sid('child'), displayTitle: 'c', running: true, blank: false, updatedAt: 1, retainedBy: {}, ...child }]
  return {
    ids: summaries.map(row => row.id),
    byId: Object.fromEntries(summaries.map(row => [row.id, row])),
    phase: 'ready',
    projectionsBySession: {
      [sid('root')]: { state: 'ready', error: null, values: child === undefined ? {} : {
        subagentCatalog: [{ id: sid('child'), createdAt: 1, mode: 'continuable', label: 'Find hero files', name: 'hero' }],
      } },
    },
  }
}

function renderCard(state: SessionListState, phase: 'start' | 'result' = 'start', running?: boolean) {
  const store = createSnapshotStore<SessionListState>(state)
  const status = createSnapshotStore(new Map(running === undefined ? [] : [[sid('child'), { running }]]))
  const openChild = vi.fn()
  const refreshCatalog = vi.fn()
  const block = phase === 'result'
    ? { kind: 'tool-result', args: args({ description: 'Find hero files' }), isError: false, meta: { kind: 'activation', name: 'hero' } }
    : { args: args({ description: 'Find hero files' }) }
  const props = {
    phase, block, sessionId: sid('root'), toolName: 'subagent', t, openChild, refreshCatalog,
    useSessionList: bindSnapshotSelector(store), useSessionStatus: bindSnapshotSelector(status),
  } as unknown as SubagentToolCardProps
  render(<SubagentToolCard {...props} />)
  return { store, status, openChild, refreshCatalog }
}

describe('SubagentToolCard', () => {
  it('shows starting until the catalog names the child', () => {
    renderCard(list())
    expect(screen.getByText('Find hero files')).toBeTruthy()
    expect(screen.getByText('Starting…')).toBeTruthy()
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
  })

  it('asks for the catalog once the receipt lands without a matching entry', () => {
    const { refreshCatalog } = renderCard(list(), 'result')
    expect(refreshCatalog).toHaveBeenCalledTimes(1)
  })

  it('shows the child model and its latest step, follows updates, and opens the child', () => {
    const { store, status, openChild } = renderCard(list({
      projectionValues: { subagentActivity: { tool: 'grep', detail: 'hero' }, modelSelection: { lastUsed: { provider: 'p', model: 'qwen4' }, next: null } },
    }), 'result', true)
    expect(screen.getByText('qwen4')).toBeTruthy()
    expect(screen.getByText('grep · hero')).toBeTruthy()
    act(() => { status.set(new Map([[sid('child'), { running: false }]])) })
    act(() => { store.set(list({ running: false, projectionValues: { subagentTiming: { settledMs: 65_000, lastTurnCompleted: true } } })) })
    expect(screen.getByText('completed · 1m 05s')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Find hero files' }))
    expect(openChild).toHaveBeenCalledWith({ parentSessionId: sid('root'), childSessionId: sid('child'), mode: 'continuable' })
  })

  it('matches by agent name once known, else by the newest entry with the description', () => {
    const entries = [
      { id: sid('a'), createdAt: 1, mode: 'continuable' as const, label: 'x', name: 'one' },
      { id: sid('b'), createdAt: 2, mode: 'continuable' as const, label: 'x', name: 'two' },
    ]
    expect(findCatalogEntry(entries, 'one', 'x')?.id).toBe('a')
    expect(findCatalogEntry(entries, undefined, 'x')?.id).toBe('b')
    expect(findCatalogEntry(entries, undefined, '')).toBeUndefined()
  })
})
