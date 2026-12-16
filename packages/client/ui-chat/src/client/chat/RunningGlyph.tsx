/** Animated asterisk glyph and static SVG fallback for the running Chat status. */
import css from './ChatView.module.css'

const REST_PATH = 'M8 2.5V13.5M3.24 5.25L12.76 10.75M3.24 10.75L12.76 5.25'

/**
 * Render the decorative running icon in the style of Claude Code's spinner; CSS owns the glyph frames and timing.
 * @returns the animated glyph seat and static SVG asterisk, selected by motion and forced-color preferences.
 */
export function RunningGlyph() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <span className={css.runningGlyphAnimated} />
      <svg className={css.runningGlyphStill} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={REST_PATH} stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
      </svg>
    </span>
  )
}
