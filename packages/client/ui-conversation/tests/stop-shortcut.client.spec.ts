// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionPendingInteractionBase } from '@deepseek-ai/dsh-client-ui-session/client'
import type { Shortcuts, ShortcutContext, ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { makeTranslate, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { MutableSessionEventSource } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import { UiConversation } from '../src/client/conversation/assembly.ts'
import { ComposerBlockRegistry } from '../src/client/input/blocks.ts'
import { InputHub } from '../src/client/input/hub.ts'
import { ConversationController } from '../src/client/service.ts'
import { installStopShortcut } from '../src/client/stop-shortcut.ts'
import { zh } from '../src/client/locales.ts'

const disposers: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  document.body.replaceChildren()
})

async function bench() {
  const runtime = await SlotTestRuntime.create()
  disposers.push(() => runtime.dispose())
  const cancel = vi.fn(() => Promise.resolve({ ok: true as const, value: { accepted: true as const } }))
  await runtime.sessions.add({ id: 's1', snapshot: { running: true }, session: { cancel }, events: [
    { type: 'event', event: { type: 'turn/start', seq: SessionSeq(1), time: 1, data: { turn: 1 } } },
  ] })
  const reference = runtime.sessions.retain('s1' as SessionId)
  await reference.ready
  const hub = new InputHub(runtime.ctx, makeTranslate(zh, {}))
  const fiber = runtime.ctx.plugin(ConversationController, {
    input: hub, blocks: new ComposerBlockRegistry(), maxConcurrentFileUploads: createSnapshotStore(2),
  })
  await fiber.await()
  const conversation = new UiConversation(runtime.ctx, runtime.sessions)
  let listener: Parameters<Shortcuts['observeFixedInput']>[0] | undefined
  const shortcuts = {
    observeFixedInput: (callback: NonNullable<typeof listener>) => {
      listener = callback
      return () => { listener = undefined }
    },
  } as Shortcuts
  const stop = (sessionId: SessionId): void => {
    const scoped = runtime.sessions.scope(sessionId)!.get('conversation') as ConversationController
    void scoped.cancel()
  }
  const dispose = installStopShortcut(shortcuts, runtime.sessions,
    binding => conversation.binding(binding).openTurn, runtime.ctx.uiSession, stop)
  disposers.push(dispose)
  const root = document.createElement('div')
  root.dataset.conversationSession = 's1'
  root.dataset.conversationRegion = 'chat'
  document.body.append(root)
  const input = document.createElement('textarea')
  input.dataset.conversationRegion = 'composer'
  root.append(input)
  input.focus()
  const press = (overrides: Partial<ShortcutGesture> = {}, target: Element = input,
    context: Partial<ShortcutContext> = {}) => {
    const consume = vi.fn()
    listener?.({ type: 'keydown', gesture: { code: 'Escape', control: false, alt: false, shift: false,
      meta: false, repeat: false, composing: false, defaultPrevented: false, ...overrides },
    context: { region: 'editable', modal: null, target, ...context }, consume })
    return consume
  }
  return { runtime, cancel, input, root, press, dispose,
    reset: () => listener?.({ type: 'reset' }),
    events: reference.binding.eventSource as MutableSessionEventSource }
}

describe('fixed stop routing', () => {
  it('cancels through the scoped ConversationController on one eligible Escape', async () => {
    const b = await bench()
    expect(b.press()).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(b.cancel).toHaveBeenCalledOnce()
  })

  it.each(['repeat', 'composing', 'defaultPrevented', 'control', 'alt', 'shift', 'meta'] as const)(
    'ignores a press when %s owns the key', async (field) => {
      const b = await bench()
      expect(b.press({ [field]: true })).not.toHaveBeenCalled()
      expect(b.cancel).not.toHaveBeenCalled()
    },
  )

  it('ignores other keys, modal ownership and presses outside Conversation', async () => {
    const b = await bench()
    expect(b.press({ code: 'KeyA' })).not.toHaveBeenCalled()
    expect(b.press({}, b.input, { modal: 'settings' })).not.toHaveBeenCalled()
    expect(b.press({}, document.body)).not.toHaveBeenCalled()
    expect(b.press({}, b.input, { region: 'terminal' })).not.toHaveBeenCalled()
    b.reset()
    expect(b.cancel).not.toHaveBeenCalled()
  })

  it('leaves Escape to a pending approval of this Session only', async () => {
    const b = await bench()
    const publish = b.runtime.ctx.uiSession.registerPendingInteraction<SessionPendingInteractionBase>(() => 0)
    const remove = publish({ kind: 'approval', key: 'request-a', sessionId: 's1' as SessionId }, async () => {})
    expect(b.press()).not.toHaveBeenCalled()
    remove()
    const removeOther = publish({ kind: 'approval', key: 'request-other', sessionId: 's2' as SessionId }, async () => {})
    b.press()
    await Promise.resolve()
    expect(b.cancel).toHaveBeenCalledOnce()
    removeOther()
  })

  it('excludes terminal, iframe, approval and inert descendants even inside Conversation', async () => {
    const b = await bench()
    for (const [tag, attribute] of [['div', 'class'], ['iframe', ''], ['div', 'data-approval-key'], ['div', 'inert']]) {
      const element = document.createElement(tag!)
      if (attribute !== '') element.setAttribute(attribute!, attribute === 'class' ? 'xterm' : '')
      b.root.append(element)
      expect(b.press({}, element)).not.toHaveBeenCalled()
    }
    expect(b.cancel).not.toHaveBeenCalled()
  })

  it('ignores idle and removed Sessions', async () => {
    const b = await bench()
    await b.runtime.sessions.updateSessionSnapshot('s1', (draft) => { draft.running = false })
    expect(b.press()).not.toHaveBeenCalled()
    await b.runtime.sessions.updateSessionSnapshot('s1', (draft) => { draft.running = true; draft.removed = true })
    expect(b.press()).not.toHaveBeenCalled()
    expect(b.cancel).not.toHaveBeenCalled()
  })

  it('requires a live binding and observed turn start', async () => {
    const b = await bench()
    b.root.dataset.conversationSession = 'missing'
    expect(b.press()).not.toHaveBeenCalled()
    b.root.dataset.conversationSession = 's1'
    b.events.replace([], false)
    expect(b.press()).not.toHaveBeenCalled()
    expect(b.cancel).not.toHaveBeenCalled()
  })

  it('uses the existing stop path for continuable children and excludes one-shot children', async () => {
    const b = await bench()
    await b.runtime.sessions.updateSessionSnapshot('s1', (draft) => {
      draft.subagent = { address: { parentSessionId: 'parent' as SessionId,
        childSessionId: 's1' as SessionId, mode: 'one-shot' } }
    })
    expect(b.press()).not.toHaveBeenCalled()
    await b.runtime.sessions.updateSessionSnapshot('s1', (draft) => {
      draft.subagent = { address: { parentSessionId: 'parent' as SessionId,
        childSessionId: 's1' as SessionId, mode: 'continuable' } }
    })
    b.press()
    await Promise.resolve()
    expect(b.cancel).toHaveBeenCalledOnce()
  })

  it('ignores a finished turn and presses after disposal', async () => {
    const b = await bench()
    b.events.append({ type: 'event', event: { type: 'turn/end', seq: SessionSeq(2), time: 2,
      data: { turn: 1, reason: { kind: 'completed' } } } })
    expect(b.press()).not.toHaveBeenCalled()
    b.dispose()
    expect(b.press()).not.toHaveBeenCalled()
    expect(b.cancel).not.toHaveBeenCalled()
  })
})
