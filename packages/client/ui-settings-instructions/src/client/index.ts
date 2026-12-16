/**
 * Instructions settings page, browser half: a Settings section that edits the
 * user instruction file and, for the Session shown in the main view, its
 * project's shared and personal instruction files, over the
 * `instructionFiles` Remote this package's Host half serves.
 * @module @deepseek-ai/dsh-client-ui-settings-instructions/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the generated Remote API and the ctx.remote merge through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: the ctx.sessions merge.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: declares the `mainView` reference source.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the settings SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { InstructionsController } from './instructions-controller.ts'
import { InstructionsSection } from './InstructionsSection.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type InstructionsLocaleKey } from './locales.ts'

export type { InstructionsSectionProps } from './InstructionsSection.tsx'
export type { InstructionFileDraft, InstructionFilesRemote, InstructionsFace, InstructionsState } from './instructions-controller.ts'
export type { InstructionsLocaleKey } from './locales.ts'
export type * from '../types.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Instructions settings page copy. */
    'settings.instructions': InstructionsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'settings.instructions'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'sessions', 'remote', 'remote.instructionFiles']

/**
 * Register the Instructions section in Settings.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-settings-instructions: dictionaries')
  const controller = new InstructionsController(ctx.remote.instructionFiles, () =>
    Object.values(ctx.sessions.list.getSnapshot().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id)
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'instructions',
    order: 30,
    label: () => t('nav'),
    locale: NS,
    inject: () => controller.inject(),
  }, InstructionsSection))
}
