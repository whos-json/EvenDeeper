/** Crosshair glyph drawn in `currentColor` with the product icons' one-pixel stroke. */
import type { ReactNode } from 'react'

/**
 * Render the crosshair: a ring with four ticks and a centre dot.
 * @param props - rendered square size in pixels.
 * @returns the decorative SVG, hidden from assistive technology.
 */
export function CrosshairIcon({ size = 16 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1} strokeLinecap="round" aria-hidden="true" data-icon="follow-agent-crosshair">
      <circle cx={8} cy={8} r={5} />
      <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
      <circle cx={8} cy={8} r={0.9} fill="currentColor" stroke="none" />
    </svg>
  )
}
