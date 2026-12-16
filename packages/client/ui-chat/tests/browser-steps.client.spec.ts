import { describe, expect, it } from 'vitest'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ToolResultNode, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { processActivity } from '../src/client/conversation-nodes/process-activity.ts'
import { browserTitle } from '../src/client/chat/step-process.ts'
import { en, zh } from '../src/client/locale.ts'
import type { ChatViewSlotProps } from '../src/client/contract/slots.ts'

const turn: TurnLocation = {
  turn: 1, status: 'open', steps: [], end: undefined,
  start: { type: 'turn/start', seq: SessionSeq(1), time: 1, data: { turn: 1 } },
  data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
}

function translator(dictionary: Record<string, string>): ChatViewSlotProps['t'] {
  return ((key: string, vars?: Record<string, string>) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/gu, (_match, name: string) => vars?.[name] ?? `{${name}}`)) as ChatViewSlotProps['t']
}

function running(key: string, time: number, name: string): ChatNode<'tool-call'> {
  return {
    key, id: key, kind: 'tool-call', target: 'chat', anchorSeq: time,
    location: { kind: 'turn', turn }, visibility: 'visible',
    data: { root: { phase: 'start' as const, args: PartialArguments.fromText('{}'), callId: key, name, argsRaw: '{}', turn: 1, step: 1, time, subCalls: [] } },
  }
}

function settled(key: string, time: number, name: string): ChatNode<'tool-call'> {
  const root: ToolResultNode = {
    kind: 'tool-result', seq: time, time: time + 1, callId: key, name, args: PartialArguments.fromText('{}'),
    call: { name, argsRaw: '{}' }, callTime: time, content: [], isError: false, subCalls: [],
  }
  return { ...running(key, time, name), data: { root } }
}

describe('browser step groups', () => {
  it('titles a finished browser-only group with its actions and step count', () => {
    const summary = processActivity([settled('a', 10, 'browser_click'), settled('b', 20, 'browser_wait'), settled('c', 30, 'browser_screenshot')])
    expect(summary.browser).toEqual({ actions: ['click', 'wait', 'capture'], steps: 3, startedAt: 10 })
    expect(browserTitle(summary.browser!, false, translator(en))).toBe('Clicked, waited, captured page in 3 steps')
  })

  it('titles a running group with the first three actions, the rest as +N, and the step count', () => {
    const names = ['browser_navigate', 'browser_wait', 'browser_click', 'browser_type', 'browser_key', 'browser_scroll',
      'browser_find', 'browser_read_page', 'browser_click', 'browser_tabs']
    const nodes = names.map((name, index) => index === names.length - 1 ? running(`n${index}`, index, name) : settled(`n${index}`, index, name))
    const summary = processActivity(nodes)
    expect(summary.running).toBe('browser')
    expect(browserTitle(summary.browser!, true, translator(en))).toBe('Opening, waiting, clicking +6 in 10 steps')
    expect(browserTitle(summary.browser!, true, translator(zh))).toBe('正在打开，正在等待，正在点击 +6，共 10 步')
  })

  it('uses the singular for one step and leaves mixed groups to the generic title', () => {
    const one = processActivity([settled('a', 1, 'browser_navigate')])
    expect(browserTitle(one.browser!, false, translator(en))).toBe('Opened in 1 step')
    const mixed = processActivity([settled('a', 1, 'browser_navigate'), settled('b', 2, 'bash')])
    expect(mixed.browser).toBeUndefined()
    expect(mixed.counts.map(count => count.kind)).toEqual(['browser', 'commands'])
  })
})
