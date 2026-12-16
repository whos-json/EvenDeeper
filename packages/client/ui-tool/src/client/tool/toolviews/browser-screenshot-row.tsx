// browser_screenshot toolview: the generic row followed by the captured page as a
// compact inline image, always visible like a screenshot in Claude's browser
// transcript. The image goes through the Tool-owned `tool.call.images` slot that
// the attachment plugin fills; a running or failed call shows the row alone.

import type { Context } from '@deepseek-ai/cordis'
import { IconBrowseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { toolFileInject } from '../file-menu.ts'
import { browserScreenshotImages } from '../models/image-card-model.ts'
import { formatResultImage, toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import type { ReadImageRowProps } from './read-family-row.tsx'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import css from './browser-screenshot-row.module.css'

/**
 * browser_screenshot row: the tool row, then the screenshot inline.
 * @param props - toolview runtime share with the declared image slot.
 * @returns the row and, once settled, its image.
 */
export function BrowserScreenshotRow({ toolName, block, cwd, home, renderSlot, loadImage, useDisclosure, inspect, t }: ReadImageRowProps) {
  const model = toolRowModel(toolName, block, cwd, home, image => formatResultImage(image, t))
  const images = browserScreenshotImages(block)
  return (
    <>
      <ToolRow
        useDisclosure={useDisclosure}
        t={t}
        variant={model.variant}
        toolName={toolName}
        icon={<IconBrowseOutlineRegular size={14} />}
        title={t(model.titleKey)}
        summary={model.summary}
        bodyRaw={null}
        output={model.output}
        errorSummary={model.errorSummary}
        state={model.state}
        inspect={inspect}
      />
      {images !== null && (
        <div className={css.shot} data-browser-screenshot>{renderSlot('tool.call.images', { images, loadImage, align: 'start' })}</div>
      )}
    </>
  )
}

/** Registrant for the `browser_screenshot` key, declaring the image slot it dispatches. */
export const browserScreenshotToolview = {
  name: 'browser-screenshot-toolview',
  inject: ['slots', 'sessions'],
  /**
   * Register the browser_screenshot row into the Tool-owned keyed view slot.
   * @param ctx - registrant context.
   */
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({
        name: 'tool.call.toolview',
        key: 'browser_screenshot',
        locale: NS,
        inject: toolFileInject(ctx),
        children: { 'tool.call.images': { kind: 'single', scope: 'session' } },
      }, BrowserScreenshotRow))
  },
}
