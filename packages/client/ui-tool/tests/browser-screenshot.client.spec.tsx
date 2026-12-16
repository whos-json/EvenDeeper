// @vitest-environment jsdom
// The browser_screenshot row: the generic tool row plus the captured page drawn inline through the
// `tool.call.images` slot without expanding the row; running and failed calls show the row alone.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import { contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { StartedToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MessageImageLoader } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { en } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { ToolImagesOwnerProps, ToolTreeProps } from '../src/client/contract/slots.ts'
import { browserScreenshotImages } from '../src/client/tool/models/image-card-model.ts'
import { BrowserScreenshotRow } from '../src/client/tool/toolviews/browser-screenshot-row.tsx'

afterEach(cleanup)

const t: ToolTreeProps['t'] = makeTranslate(en, commonEn)
const shot: ImageAttachmentRef = {
  attachmentId: brandString<AttachmentId>('sha256:0d5a'), mediaType: 'image/jpeg', bytes: 20_000, width: 1280, height: 800,
}
const settled = (over: Partial<ToolResultNode> = {}): ToolResultNode => ({
  kind: 'tool-result', seq: 10, time: 2_000, callId: 'c1', name: 'browser_screenshot', args: PartialArguments.fromText('{}'),
  call: { name: 'browser_screenshot', argsRaw: '{}' }, callTime: 1_000,
  content: [{ type: 'text', text: 'Screenshot of tab 1 (http://127.0.0.1:8765/), 1280x800 CSS pixels.' }, { type: 'image', attachment: shot }],
  isError: false, subCalls: [], ...over,
})
const running: StartedToolCall = {
  phase: 'start', args: PartialArguments.fromText('{}'), callId: 'c1', name: 'browser_screenshot', argsRaw: '{}', turn: 1, step: 1, time: 1_000, subCalls: [],
}
const loadImage: MessageImageLoader = vi.fn(() => Promise.resolve('blob:shot'))
const renderSlot: PropsRenderSlots<'tool.call.images'>['renderSlot'] = (_key: 'tool.call.images', owner: ToolImagesOwnerProps) => (
  <img data-shot alt="" src={'attachment' in owner.images[0]! ? owner.images[0].attachment.attachmentId : ''} />
)

const props = (block: StartedToolCall | ToolResultNode): Parameters<typeof BrowserScreenshotRow>[0] => ({
  useDisclosure, callId: 'c1', toolName: 'browser_screenshot', block, renderSlot, loadImage,
  openFile: vi.fn(), useContextMenu: contextMenuHook(), resolveFilePath: (path: string) => path,
  sessionId: 's1' as SessionId, t,
} as Parameters<typeof BrowserScreenshotRow>[0])

describe('BrowserScreenshotRow', () => {
  it('shows a settled screenshot inline without expanding the row', () => {
    const view = render(<BrowserScreenshotRow {...props(settled())} />)
    expect(view.container.querySelector('[data-browser-screenshot] img[data-shot]')?.getAttribute('src')).toBe('sha256:0d5a')
    expect(view.container.textContent).toContain('browser_screenshot')
  })

  it('shows the row alone while running or after a failure', () => {
    expect(render(<BrowserScreenshotRow {...props(running)} />).container.querySelector('[data-browser-screenshot]')).toBeNull()
    cleanup()
    expect(render(<BrowserScreenshotRow {...props(settled({ isError: true }))} />).container.querySelector('[data-browser-screenshot]')).toBeNull()
  })

  it('reads images only from browser_screenshot results', () => {
    expect(browserScreenshotImages(settled())).toEqual([{ attachment: shot }])
    expect(browserScreenshotImages(settled({ call: { name: 'read_image', argsRaw: '{}' } }))).toBeNull()
  })
})
