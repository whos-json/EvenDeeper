/** Inline delegation card for a `subagent` Tool call: the child's title, model, live status line, and a link to its transcript. */
import { useEffect, useState } from 'react'
import type { SessionListState, SessionProjectionMap, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconChevronRightOutlineRegular, StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import { formatDuration } from './SubagentCatalog.tsx'
import css from './SubagentToolCard.module.css'

/** Business face the card's slot registration injects. */
export type SubagentToolCardInjected = {
  hooks: { sessionList: HostObservable<SessionListState> }
  /** Open the child Session's transcript. */
  openChild: (address: SubagentAddress) => void
  /** Re-read the parent's projections when its catalog does not yet hold this call's child. */
  refreshCatalog: () => void
}

export type SubagentToolCardProps = ToolCallViewProps & PropsLocale<'subagent'> & InjectFace<SubagentToolCardInjected>

type CatalogEntry = SessionProjectionMap['subagentCatalog'][number]

function firstLine(value: string | undefined): string {
  return value?.trim().split(/\r?\n/u, 1)[0]?.trim() ?? ''
}

/** The child's agent name from a settled activation receipt; undefined before the result or for other receipts. */
export function activationName(meta: unknown): string | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const record = meta as { kind?: unknown; name?: unknown }
  return record.kind === 'activation' && typeof record.name === 'string' ? record.name : undefined
}

/**
 * Find the parent's catalog entry this call created: by agent name once the receipt names it, else the newest entry
 * whose creation label is the call's description.
 * shortcut: two concurrent calls with one description share the newest entry until their receipts land; key catalog
 * entries by call id if that matters.
 */
export function findCatalogEntry(
  catalog: readonly CatalogEntry[] | undefined, name: string | undefined, description: string,
): CatalogEntry | undefined {
  if (catalog === undefined) return undefined
  if (name !== undefined) return catalog.findLast(entry => (entry.mode === 'continuable' || entry.mode === 'external') && entry.name === name)
  return description === '' ? undefined : catalog.findLast(entry => entry.label === description)
}

/** Model id of the child's latest request, read structurally: the selection fold belongs to the agent package. */
export function childModel(summary: SessionSummary | undefined): string | undefined {
  type Selection = { lastUsed?: { model?: unknown } | null; next?: { model?: unknown } | null }
  const selection = (summary?.projectionValues as { modelSelection?: Selection } | undefined)?.modelSelection
  const model = selection?.lastUsed?.model ?? selection?.next?.model
  return typeof model === 'string' && model !== '' ? model : undefined
}

/** Status line and dot of the card. */
export interface CardStatus {
  readonly dot: StateDotState
  readonly text: string
  /** Whether the line is a live activity and should tick. */
  readonly live: boolean
}

/**
 * Derive the card's dot and one-line status from the call and its child Session.
 * @returns the dot state, the status line, and whether it is live.
 */
export function cardStatus(input: {
  readonly callFailed: string | undefined
  readonly entry: CatalogEntry | undefined
  readonly summary: SessionSummary | undefined
  readonly running: boolean | undefined
  readonly now: number
  readonly t: SubagentToolCardProps['t']
}): CardStatus {
  const { callFailed, entry, summary, running, now, t } = input
  if (callFailed !== undefined) return { dot: 'error', text: callFailed || t('card.failed'), live: false }
  if (entry === undefined) return { dot: 'ongoing', text: t('card.starting'), live: true }
  const timing = summary?.projectionValues?.subagentTiming
  if (running === true) {
    const activity = summary?.projectionValues?.subagentActivity
    const text = activity == null ? t('activity.running') : [activity.tool, activity.detail].filter(Boolean).join(' · ')
    return { dot: 'ongoing', text, live: true }
  }
  const open = timing?.active === undefined ? 0 : Math.max(0, Math.min(now, timing.active.through) - timing.active.since)
  const elapsed = timing === undefined ? undefined : formatDuration(timing.settledMs + open, t)
  const join = (label: string) => elapsed === undefined ? label : `${label} · ${elapsed}`
  if (timing?.lastTurnCompleted === true) return { dot: 'done', text: join(t('activity.completed')), live: false }
  if (timing?.lastTurnCompleted === false) return { dot: 'error', text: join(t('card.failed')), live: false }
  return { dot: 'idle', text: t('activity.inactive'), live: false }
}

/**
 * Delegation card: title, model chip, status dot and chevron on one line, the child's latest step underneath; the
 * whole card opens the child's transcript.
 */
export function SubagentToolCard(props: SubagentToolCardProps) {
  const { block, sessionId, useSessionList, useSessionStatus, openChild, refreshCatalog, t } = props
  const description = firstLine(block.args.text('description')) || firstLine(block.args.text('prompt'))
  const result = props.phase === 'result' ? props.block : undefined
  const name = activationName(result?.meta)
  const parentId = sessionId
  const entry = useSessionList(list => findCatalogEntry(list.projectionsBySession[parentId]?.values.subagentCatalog, name, description))
  const summary = useSessionList(list => entry === undefined ? undefined : list.byId[entry.id])
  const live = useSessionStatus(statuses => entry === undefined ? undefined : statuses.get(entry.id)?.running)
  const running = live ?? summary?.running
  const callFailed = result?.isError === true ? firstLine(result.error?.reason) : undefined
  const missing = entry === undefined && result !== undefined && callFailed === undefined
  useEffect(() => { if (missing) refreshCatalog() }, [missing, refreshCatalog])
  const [now, setNow] = useState(() => Date.now())
  const status = cardStatus({ callFailed, entry, summary, running, now, t })
  useEffect(() => {
    if (!status.live) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [status.live])
  const title = entry?.label || description || summary?.title || t('card.starting')
  const model = childModel(summary)
  const openable = entry !== undefined && entry.mode !== 'external'
  const open = (): void => {
    if (entry === undefined || entry.mode === 'external') return
    openChild({ parentSessionId: parentId, childSessionId: entry.id, mode: entry.mode })
  }
  return (
    <button
      type="button"
      className={css.card}
      data-subagent-card=""
      data-state={status.dot}
      disabled={!openable}
      aria-label={t('card.open.aria', { label: title })}
      onClick={open}
    >
      <span className={css.head}>
        <span className={css.title}>{title}</span>
        {model !== undefined && <span className={css.model}>{model}</span>}
        <span className={css.dot}><StateDot state={status.dot} /></span>
        <span className={css.chevron} aria-hidden><IconChevronRightOutlineRegular size={14} /></span>
      </span>
      <span className={css.status} aria-live="polite">{status.text}</span>
    </button>
  )
}
