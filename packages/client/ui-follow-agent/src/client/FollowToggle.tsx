/** Session header entry that turns following the agent on and off. */
import type { ReactNode } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CrosshairIcon } from './CrosshairIcon.tsx'
import css from './FollowToggle.module.css'

/** Shortcut command id of the toggle. */
export const FOLLOW_SHORTCUT = 'agent.followToggle'

/** Business face of the header toggle, bound to one Session. */
export interface FollowToggleInjected {
  readonly hooks: {
    /** Whether this Session's pane follows the agent. */
    readonly following: ObservableSnapshot<boolean>
    /** Shortcut catalog, for the toggle's keycaps. */
    readonly shortcuts: ObservableSnapshot<readonly ShortcutCatalogEntry[]>
  }
  /**
   * Start or stop following; starting also opens the follow pane.
   * @param following - the new state.
   */
  readonly setFollowing: (following: boolean) => void
}

/** Full props of the header toggle. */
export type FollowToggleProps =
  PropsRuntime<'conversation.session.header.utilities'>
  & InjectFace<FollowToggleInjected>
  & PropsLocale<'followAgent'>

/** Keycaps absent from the catalog keep one array identity. */
const NO_KEYS: readonly string[] = []

/**
 * Render the crosshair toggle; pressed while the pane follows the agent, and accent-coloured then.
 * @param props - the Session's follow state, the shortcut catalog, the setter, and copy.
 * @returns the header entry.
 */
export function FollowToggle({ useFollowing, useShortcuts, setFollowing, t }: FollowToggleProps): ReactNode {
  const following = useFollowing(value => value)
  const keys = useShortcuts(rows => rows.find(row => row.id === FOLLOW_SHORTCUT)?.keys ?? NO_KEYS)
  const label = following ? t('toggle.stop') : t('toggle.follow')
  return (
    <Tooltip label={label} shortcutKeys={keys} side="bottom" delayMs={500}>
      <Button
        size="sm"
        className={css.trigger}
        aria-pressed={following}
        aria-label={t('toggle.follow')}
        data-follow-agent-toggle=""
        onClick={() => { setFollowing(!following) }}
      >
        <CrosshairIcon />
      </Button>
    </Tooltip>
  )
}
