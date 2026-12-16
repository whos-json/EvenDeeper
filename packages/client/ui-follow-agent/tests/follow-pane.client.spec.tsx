// @vitest-environment jsdom
/**
 * The follow pane and toggle in the DOM: the inline diff with removed, typed, and caret marks; user wheel, pointer,
 * and key input stop following; the resume control and the toggle start it again; summary rows for capped files.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { FollowPane } from '../src/client/FollowPane.tsx'
import { FollowToggle } from '../src/client/FollowToggle.tsx'
import { en } from '../src/client/locales.ts'
import { IDLE_VIEW, type FollowView } from '../src/client/view-model.ts'

afterEach(cleanup)
const t = makeTranslate(en, commonEn)

function hook<T>(source: ObservableSnapshot<T>) {
  return <S,>(select: (value: T) => S): S => select(useSyncExternalStore(source.subscribe, source.getSnapshot))
}

const LIVE: FollowView = {
  ...IDLE_VIEW, status: 'ready', path: 'src/a.ts', tool: 'edit', phase: 'streaming', callId: 'c',
  before: 'one\ntwo', removed: 'three', inserted: 'THR', after: 'four', caret: 3, anchor: 'caret',
}

function renderPane(view: FollowView, following = true) {
  const viewStore = createSnapshotStore(view)
  const followingStore = createSnapshotStore(following)
  const setFollowing = vi.fn((next: boolean) => { followingStore.set(next) })
  const props = { useView: hook(viewStore), useFollowing: hook(followingStore), setFollowing, t } as unknown as Parameters<typeof FollowPane>[0]
  const result = render(<FollowPane {...props} />)
  return { ...result, setFollowing, viewStore, followingStore }
}

describe('FollowPane', () => {
  it('draws the inline diff with numbered context, struck removed lines, typed lines, and the caret', () => {
    const { container } = renderPane(LIVE)
    const lines = [...container.querySelectorAll('[class*="line"]')].map(line => line.textContent)
    expect(lines).toEqual(['one', 'two', 'three', 'THR', 'four'])
    expect(container.querySelector('[class*="removed"]')?.textContent).toBe('three')
    expect(container.querySelector('[class*="added"]')?.textContent).toBe('THR')
    expect(container.querySelector('[data-follow-anchor]')?.className).toMatch(/caret/)
    expect(screen.getByText('src/a.ts')).toBeTruthy()
    expect(screen.getByText(en['status.writing'])).toBeTruthy()
    expect(container.querySelector('[data-following]')).not.toBeNull()
  })

  it.each([
    ['wheel', (el: Element) => fireEvent.wheel(el)],
    ['pointer', (el: Element) => fireEvent.pointerDown(el)],
    ['key', (el: Element) => fireEvent.keyDown(el, { key: 'ArrowDown' })],
  ])('stops following on user %s input in the code, and resumes from the header', (_name, input) => {
    const { setFollowing } = renderPane(LIVE)
    input(screen.getByRole('region', { name: en['pane.region'] }))
    expect(setFollowing).toHaveBeenLastCalledWith(false)
    fireEvent.click(screen.getByRole('button', { name: en['pane.resume'] }))
    expect(setFollowing).toHaveBeenLastCalledWith(true)
    expect(screen.getByText(en['pane.following'])).toBeTruthy()
  })

  it('lets Tab move focus without stopping', () => {
    const { setFollowing } = renderPane(LIVE)
    fireEvent.keyDown(screen.getByRole('region', { name: en['pane.region'] }), { key: 'Tab' })
    expect(setFollowing).not.toHaveBeenCalled()
  })

  it('shows summary rows instead of code', () => {
    renderPane({ ...LIVE, status: 'too-large' })
    expect(screen.getByText(en['pane.tooLarge'])).toBeTruthy()
    cleanup()
    renderPane(IDLE_VIEW, false)
    expect(screen.getAllByText(en['pane.idle']).length).toBeGreaterThan(0)
  })

  it('marks a settled change and a read range', () => {
    const { container, viewStore } = renderPane({ ...LIVE, removed: null, phase: 'done', insertKind: 'settled', caret: null, anchor: 'inserted' })
    expect(container.querySelector('[class*="settled"]')?.textContent).toBe('THR')
    expect(container.querySelector('[data-follow-anchor]')?.textContent).toBe('THR')
    expect(screen.getByText(en['status.applied'])).toBeTruthy()
    act(() => { viewStore.set({ ...LIVE, tool: 'read', phase: 'done', removed: null, insertKind: 'read', caret: null, anchor: 'inserted' }) })
    expect(container.querySelector('[class*="read"]')?.textContent).toBe('THR')
  })
})

describe('FollowToggle', () => {
  it('reflects and flips the follow state', () => {
    const followingStore = createSnapshotStore(false)
    const shortcuts = createSnapshotStore([{ id: 'agent.followToggle', keys: ['Ctrl', 'Alt', 'F'] }])
    const setFollowing = vi.fn()
    const props = { useFollowing: hook(followingStore), useShortcuts: hook(shortcuts), setFollowing, t } as unknown as Parameters<typeof FollowToggle>[0]
    render(<FollowToggle {...props} />)
    const button = screen.getByRole('button', { name: en['toggle.follow'] })
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button)
    expect(setFollowing).toHaveBeenCalledWith(true)
  })
})
