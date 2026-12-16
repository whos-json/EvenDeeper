/**
 * Browser half: follow the agent. A crosshair toggle in the Session header (and its shortcut) opens a right-Sidebar
 * pane that shows the file the agent reads or writes, with streaming tool arguments drawn as a live inline diff.
 *
 * Calls come from the package's own `follow-agent` Conversation target; files are read through the workspace
 * Remote. Every import from another client plugin is a type.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutBinding, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { FOLLOW_LIMIT_DEFAULTS } from '../defaults.ts'
import type { FollowAgentConfig, FollowAgentLimits } from '../types.ts'
import { FollowController } from './controller.ts'
import { FOLLOW_TARGET, registerFollowTarget } from './definition.ts'
import { FollowPane, FollowTitle, type FollowPaneInjected } from './FollowPane.tsx'
import { FOLLOW_SHORTCUT, FollowToggle, type FollowToggleInjected } from './FollowToggle.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type FollowAgentKey } from './locales.ts'
import { readFollowFile } from './read-file.ts'

export type { FollowAgentKey } from './locales.ts'
export type { FollowCall, FollowPhase, FollowSnapshot, FollowViewNode } from './definition.ts'
export type { FollowPaneInjected, FollowPaneProps } from './FollowPane.tsx'
export type { FollowToggleInjected, FollowToggleProps } from './FollowToggle.tsx'
export type { FollowView } from './view-model.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The follow toggle, its shortcut, and the follow pane. */
    followAgent: FollowAgentKey
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** The follow pane reads its Session from the tab, so it takes no parameters. */
    'follow-agent': Readonly<Record<string, never>>
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'followAgent'
/** Tab type id, and the key its body and title register under. */
const PANE_ID = '@deepseek-ai/dsh-client-ui-follow-agent'
/** Tab kind of the follow pane. */
const PANE_KIND = 'follow-agent'
/** The same chord on every platform. Primary+Alt+F is taken by session.fork on macOS; Primary+Alt+L (lock on) is free everywhere. */
const TOGGLE_BINDING: ShortcutBinding = { code: 'KeyL', modifiers: ['primary', 'alt'] }

/** Services for the target, the header seat, the Sidebar pane, file reads, and the shortcut. */
export const inject = [
  'slots', 'locale', 'sessions', 'uiConversation', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles', 'shortcuts',
]

/**
 * Register the target, the header toggle, the pane, and the shortcut.
 * @param ctx - client root context.
 * @param config - Host-synced live-view caps; an absent value uses the defaults.
 */
export function apply(ctx: ClientContext, config: SyncedConfig<FollowAgentConfig>): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-follow-agent: dictionaries')
  const t = ctx.locale.bind(NS)
  registerFollowTarget(ctx)

  const limits = (): FollowAgentLimits => config.limits.get() ?? FOLLOW_LIMIT_DEFAULTS
  // One controller per Session binding: a replaced binding brings a new target, so it gets a new controller.
  const controllers = new Map<SessionBinding, FollowController>()
  ctx.effect(() => () => {
    for (const controller of controllers.values()) controller.dispose()
    controllers.clear()
  }, 'ui-follow-agent: controllers')
  const controllerOf = (sessionId: SessionId): FollowController => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) throw new Error(`ui-follow-agent: unknown session "${sessionId}"`)
    let controller = controllers.get(binding)
    if (controller === undefined) {
      controller = new FollowController({
        target: ctx.uiConversation.binding(binding).target(FOLLOW_TARGET),
        readFile: (path, signal) => readFollowFile(
          ctx.remote, sessionId, resolveWorkspacePath(sessionDirectory(ctx.sessions, sessionId), path), limits(), signal,
        ),
        maxBytes: () => limits().maxBytes,
      })
      controllers.set(binding, controller)
    }
    return controller
  }
  const setFollowing = (sessionId: SessionId, following: boolean): void => {
    controllerOf(sessionId).setFollowing(following)
    // The pane opens in the on-screen Session, which owns the header the toggle sits in.
    if (following && ctx.sidebarRight.mounted.getSnapshot() === sessionId) ctx.sidebarRight.openContent(PANE_KIND, {}, { key: PANE_KIND })
  }

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: PANE_ID, kind: PANE_KIND, priority: 'builtin', title: () => t('pane.tab'),
  }), 'ui-follow-agent: sidebar type')
  // Closing the pane stops following, as closing a followed editor does.
  ctx.effect(() => ctx.sidebarRight.registerCloseHandler(PANE_KIND, (sessionId) => {
    controllerOf(sessionId).setFollowing(false)
  }), 'ui-follow-agent: close handler')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: PANE_ID, locale: NS,
    inject: (sessionId: SessionId): FollowPaneInjected => {
      const controller = controllerOf(sessionId)
      return {
        hooks: { view: controller.view, following: controller.following },
        setFollowing: (following) => { controller.setFollowing(following) },
      }
    },
  }, FollowPane)), 'ui-follow-agent: pane body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: PANE_ID, locale: NS,
  }, FollowTitle)), 'ui-follow-agent: pane title')

  ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'follow-agent',
    // Leftmost utility, before the Session panel toggle (order -10).
    order: -15,
    locale: NS,
    inject: (sessionId: SessionId): FollowToggleInjected => ({
      hooks: { following: controllerOf(sessionId).following, shortcuts: ctx.shortcuts.catalog },
      setFollowing: (following) => { setFollowing(sessionId, following) },
    }),
  }, FollowToggle)), 'ui-follow-agent: header toggle')

  ctx.effect(() => ctx.shortcuts.register({
    id: FOLLOW_SHORTCUT as ShortcutCommandId, label: () => t('shortcut.label'), aliases: ['follow', 'follow agent', 'crosshair'],
    defaults: {
      'desktop:macos': TOGGLE_BINDING, 'desktop:windows': TOGGLE_BINDING, 'desktop:linux': TOGGLE_BINDING,
      // Web on Linux admits only a few fixed chords, so it has no default, as for other feature commands.
      'web:macos': TOGGLE_BINDING, 'web:windows': TOGGLE_BINDING,
    },
    regions: ['page', 'editable'], modals: [],
    resolve: () => {
      const sessionId = ctx.sidebarRight.mounted.getSnapshot()
      if (sessionId === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
      return { status: 'handled', run: () => { setFollowing(sessionId, !controllerOf(sessionId).following.getSnapshot()) } }
    },
  }), 'ui-follow-agent: shortcut')
}
