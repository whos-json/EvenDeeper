/**
 * The follow pane: the file the agent is reading or writing, with the streaming change drawn as an inline diff and
 * a caret where the agent types. While following, the pane scrolls to the caret; a wheel, touch, click, or key press
 * inside the code stops following, and the header offers to resume.
 */
import { memo, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { FollowPhase } from './definition.ts'
import type { FollowAgentKey } from './locales.ts'
import { CrosshairIcon } from './CrosshairIcon.tsx'
import type { FollowInsertKind, FollowView } from './view-model.ts'
import css from './FollowPane.module.css'

/** Business face of the pane, bound to one Session. */
export interface FollowPaneInjected {
  readonly hooks: {
    /** The pane's render model. */
    readonly view: ObservableSnapshot<FollowView>
    /** Whether the pane follows the agent. */
    readonly following: ObservableSnapshot<boolean>
  }
  /**
   * Start or stop following.
   * @param following - the new state.
   */
  readonly setFollowing: (following: boolean) => void
}

/** Full props of the pane body. */
export type FollowPaneProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<FollowPaneInjected>
  & PropsLocale<'followAgent'>

/** Lines per memoized block: a growing segment redraws only its last block. */
const BLOCK_LINES = 200

/** Keys that move focus or only modify another key do not count as reading the code. */
const NEUTRAL_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta'])

function statusKey(tool: string | undefined, phase: FollowPhase | undefined): FollowAgentKey | undefined {
  if (phase === undefined) return undefined
  if (tool === 'read') return phase === 'done' ? 'status.read' : phase === 'failed' ? 'status.failed' : 'status.reading'
  if (phase === 'streaming') return 'status.writing'
  if (phase === 'running') return 'status.applying'
  return phase === 'done' ? 'status.applied' : 'status.failed'
}

/**
 * One block of lines. Lines are numbered by a CSS counter, so a block whose text is unchanged never redraws when
 * lines above it are added.
 */
const Block = memo(function Block({ text, className }: { text: string; className: string | undefined }): ReactNode {
  return text.split('\n').map((line, index) => <div key={index} className={clsx(css.line, className)}>{line}</div>)
})

/** A segment split into memoized blocks, with an optional caret at a character offset. */
function Segment({ text, className, caret, anchor }: {
  text: string
  className: string | undefined
  caret: number | null
  /** Mark the segment's first line as the scroll anchor. */
  anchor: boolean
}): ReactNode {
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  let offset = 0
  for (let start = 0; start < lines.length; start += BLOCK_LINES) {
    const chunk = lines.slice(start, start + BLOCK_LINES)
    const joined = chunk.join('\n')
    const end = offset + joined.length
    if (caret !== null && caret >= offset && caret <= end) {
      blocks.push(<CaretBlock key={start} lines={chunk} caret={caret - offset} className={className} anchor={anchor && start === 0} />)
    } else if (anchor && start === 0) {
      blocks.push(<CaretBlock key={start} lines={chunk} caret={null} className={className} anchor />)
    } else {
      blocks.push(<Block key={start} text={joined} className={className} />)
    }
    offset = end + 1
  }
  return blocks
}

/** The block holding the caret or the scroll anchor; it redraws on every change. */
function CaretBlock({ lines, caret, className, anchor }: {
  lines: readonly string[]
  caret: number | null
  className: string | undefined
  anchor: boolean
}): ReactNode {
  let consumed = 0
  return lines.map((line, index) => {
    const column = caret === null ? -1 : caret - consumed
    consumed += line.length + 1
    const marked = anchor && index === 0
    if (column < 0 || column > line.length) {
      return <div key={index} className={clsx(css.line, className)} data-follow-anchor={marked ? '' : undefined}>{line}</div>
    }
    return (
      <div key={index} className={clsx(css.line, className)}>
        {line.slice(0, column)}
        <span className={css.caret} data-follow-anchor="" aria-hidden="true" />
        {line.slice(column)}
      </div>
    )
  })
}

const INSERT_CLASS: Record<FollowInsertKind, string | undefined> = {
  live: css.added,
  settled: css.settled,
  read: css.read,
}

function Code({ view }: { view: FollowView }): ReactNode {
  return (
    <div className={css.code}>
      {view.before !== null && <Segment text={view.before} className={undefined} caret={null} anchor={false} />}
      {view.removed !== null && <Segment text={view.removed} className={css.removed} caret={null} anchor={false} />}
      {view.inserted !== null && (
        <Segment text={view.inserted} className={INSERT_CLASS[view.insertKind]} caret={view.caret} anchor={view.anchor === 'inserted'} />
      )}
      {view.after !== null && <Segment text={view.after} className={undefined} caret={null} anchor={false} />}
    </div>
  )
}

/**
 * Bring the scroll anchor to the middle of the scrollport, horizontally only when it is out of view.
 * @param scroller - the pane's scrollport.
 */
function revealAnchor(scroller: HTMLElement): void {
  const anchor = scroller.querySelector<HTMLElement>('[data-follow-anchor]')
  if (anchor === null) return
  const port = scroller.getBoundingClientRect()
  const target = anchor.getBoundingClientRect()
  scroller.scrollTop = Math.max(0, target.top - port.top + scroller.scrollTop - scroller.clientHeight / 2)
  const left = target.left - port.left + scroller.scrollLeft
  if (left < scroller.scrollLeft || left > scroller.scrollLeft + scroller.clientWidth - 48) {
    scroller.scrollLeft = Math.max(0, left - scroller.clientWidth / 2)
  }
}

/**
 * Render the pane.
 * @param props - the Session's view and follow state, the setter, and copy.
 * @returns the pane body.
 */
export function FollowPane({ useView, useFollowing, setFollowing, t }: FollowPaneProps): ReactNode {
  const view = useView(value => value)
  const following = useFollowing(value => value)
  const scroller = useRef<HTMLDivElement>(null)
  // Scrolling the DOM to the agent's position; it records no state. Programmatic scrolls raise none of the input
  // events that stop following.
  useEffect(() => {
    if (following && scroller.current !== null && view.anchor !== 'none') revealAnchor(scroller.current)
  }, [following, view])
  const pause = (): void => { if (following) setFollowing(false) }
  const onKeyDown = (event: KeyboardEvent): void => { if (!NEUTRAL_KEYS.has(event.key)) pause() }
  const status = statusKey(view.tool, view.phase)
  return (
    <section className={css.pane} data-following={following ? '' : undefined} data-follow-agent-pane="" aria-label={t('pane.title')}>
      <header className={css.header}>
        <span className={css.path} title={view.path}>{view.path ?? t('pane.title')}</span>
        {status !== undefined && <span className={css.status} data-phase={view.phase}>{t(status)}</span>}
        {following
          ? <span className={css.live}><CrosshairIcon size={14} />{t('pane.following')}</span>
          : <Button size="sm" variant="outline" className={css.resume} onClick={() => { setFollowing(true) }} data-follow-agent-resume="">{t('pane.resume')}</Button>}
      </header>
      {view.noMatch && <p className={css.note} role="status">{t('pane.noMatch')}</p>}
      <div
        ref={scroller}
        className={css.scroll}
        tabIndex={0}
        role="region"
        aria-label={t('pane.region')}
        onWheel={pause}
        onPointerDown={pause}
        onTouchStart={pause}
        onKeyDown={onKeyDown}
      >
        {view.status === 'ready' ? <Code view={view} /> : (
          <p className={css.message} role="status">
            {t(view.status === 'loading' ? 'pane.loading' : view.status === 'too-large' ? 'pane.tooLarge' : view.status === 'unreadable' ? 'pane.unreadable' : 'pane.idle')}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * Render the tab title.
 * @param props - copy.
 * @returns the crosshair and the short tab label.
 */
export function FollowTitle({ t }: PropsLocale<'followAgent'>): ReactNode {
  return <><span className={css.titleIcon}><CrosshairIcon size={16} /></span>{t('pane.tab')}</>
}
