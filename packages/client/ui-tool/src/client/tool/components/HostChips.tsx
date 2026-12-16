import { IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './HostChips.module.css'

/** Chips shown before the rest fold into one "N more" chip. */
export const HOST_CHIPS_VISIBLE = 7

/** Localized text for {@link HostChips}. */
export interface HostChipsLabels {
  /** Accessible name of the chip list. */
  list: string
  /** Label of the overflow chip for a count of hidden sites. */
  more: (count: number) => string
}

/**
 * The sites a web research call searched, as a wrapping row of chips under the tool row: the first
 * {@link HOST_CHIPS_VISIBLE} sites by name and one chip counting the rest. Each chip shows a generic
 * globe glyph rather than a site icon, so rendering never contacts the listed sites or an icon service.
 * @param props.hosts - the sites, read ones first.
 * @param props.labels - localized list name and overflow label.
 * @returns the chip list, or null when there are no sites.
 */
export function HostChips({ hosts, labels }: { hosts: readonly string[]; labels: HostChipsLabels }) {
  if (hosts.length === 0) return null
  const shown = hosts.length > HOST_CHIPS_VISIBLE + 1 ? hosts.slice(0, HOST_CHIPS_VISIBLE) : hosts
  const hidden = hosts.length - shown.length
  return (
    <ul className={css.chips} aria-label={labels.list}>
      {shown.map(host => (
        <li key={host}>
          <span className={css.chip}>
            <IconGlobeOutlineRegular size={14} className={css.icon} />
            {host}
          </span>
        </li>
      ))}
      {hidden > 0 && (
        <li>
          <span className={css.chip}>
            <IconGlobeOutlineRegular size={14} className={css.icon} />
            {labels.more(hidden)}
          </span>
        </li>
      )}
    </ul>
  )
}
