// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { SessionFace } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { Shortcuts, ShortcutContext, ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { installModeCycle, nextMode, switchMode } from '../src/client/mode-cycle.ts'

const PRESETS = ['read-only', 'workspace-write', 'danger-full-access', 'auto']

describe('permission mode cycle', () => {
  it('cycles ask, accept edits, and plan, adding bypass only once enabled', () => {
    expect(nextMode('read-only', PRESETS, true, false)).toBe('workspace-write')
    expect(nextMode('workspace-write', PRESETS, true, false)).toBe('plan')
    expect(nextMode('plan', PRESETS, true, false)).toBe('read-only')
    expect(nextMode('plan', PRESETS, true, true)).toBe('danger-full-access')
    expect(nextMode('danger-full-access', PRESETS, true, true)).toBe('read-only')
    expect(nextMode('workspace-write', PRESETS, false, false)).toBe('read-only')
    expect(nextMode('auto', PRESETS, true, false)).toBe('read-only')
    expect(nextMode('read-only', ['read-only'], false, false)).toBeUndefined()
  })

  it('switches through /plan and /permission, leaving plan mode first', async () => {
    const lines: string[] = []
    const session = { command: vi.fn((line: string) => {
      lines.push(line)
      return Promise.resolve({ ok: true, value: { matched: true } })
    }) } as unknown as SessionFace
    await switchMode(session, 'workspace-write', false, 'plan')
    await switchMode(session, 'workspace-write', true, 'read-only')
    await switchMode(session, 'workspace-write', true, 'workspace-write')
    await switchMode(session, 'read-only', undefined, 'workspace-write')
    expect(lines).toEqual(['/plan', '/plan off', '/permission read-only', '/plan off', '/permission workspace-write'])
  })

  it('rejects when the host has no matching command', async () => {
    const session = { command: () => Promise.resolve({ ok: true, value: { matched: false } }) } as unknown as SessionFace
    await expect(switchMode(session, 'read-only', undefined, 'workspace-write')).rejects.toThrow('no /permission command')
  })

  it('consumes Shift+Tab only in a composer editor that has a mode to cycle', () => {
    let listener: Parameters<Shortcuts['observeFixedInput']>[0] | undefined
    const shortcuts = { observeFixedInput: (callback: NonNullable<typeof listener>) => {
      listener = callback
      return () => { listener = undefined }
    } } as Shortcuts
    const cycle = vi.fn((_id: SessionId) => true)
    const dispose = installModeCycle(shortcuts, cycle)
    const root = document.createElement('div')
    root.dataset.conversationSession = 's1'
    const seat = document.createElement('div')
    seat.dataset.conversationRegion = 'composer'
    const editor = document.createElement('div')
    seat.append(editor)
    root.append(seat)
    const press = (gesture: Partial<ShortcutGesture> = {}, context: Partial<ShortcutContext> = {}) => {
      const consume = vi.fn()
      listener?.({ type: 'keydown', consume, gesture: { code: 'Tab', shift: true, control: false, alt: false, meta: false,
        repeat: false, composing: false, defaultPrevented: false, ...gesture },
      context: { region: 'editable', modal: null, target: editor, ...context } })
      return consume
    }
    expect(press()).toHaveBeenCalledOnce()
    expect(cycle).toHaveBeenCalledWith('s1')
    expect(press({ shift: false })).not.toHaveBeenCalled()
    expect(press({ defaultPrevented: true })).not.toHaveBeenCalled()
    expect(press({}, { region: 'page' })).not.toHaveBeenCalled()
    expect(press({}, { modal: 'settings' })).not.toHaveBeenCalled()
    cycle.mockReturnValueOnce(false)
    expect(press()).not.toHaveBeenCalled()
    dispose()
    expect(press()).not.toHaveBeenCalled()
  })
})
