// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RunningGlyph } from '../src/client/chat/RunningGlyph.tsx'

afterEach(cleanup)

describe('RunningGlyph', () => {
  it('renders a decorative glyph seat and static SVG without inline styles', () => {
    const view = render(<RunningGlyph />)
    const icon = view.container.firstElementChild!
    expect(icon.tagName).toBe('SPAN')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.children).toHaveLength(2)
    expect(icon.firstElementChild?.tagName).toBe('SPAN')
    expect(icon.firstElementChild?.childElementCount).toBe(0)
    const svg = icon.querySelector('svg')!
    expect(icon.lastElementChild).toBe(svg)
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M/)
    expect(svg.querySelector('path')?.getAttribute('stroke')).toBe('currentColor')
    expect(view.container.querySelector('animate')).toBeNull()
    expect(view.container.querySelector('[style]')).toBeNull()
  })

  it('animates the glyph only without reduced motion or forced colors', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/client/chat/ChatView.module.css'), 'utf8')
    const gated = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference) and (forced-colors: none)'))
    expect(gated).toMatch(/\.runningGlyphAnimated::before \{[^}]*animation: running-glyph /)
    expect(css.indexOf('animation: running-glyph')).toBeGreaterThan(css.indexOf('@media (prefers-reduced-motion: no-preference) and (forced-colors: none)'))
    const frames = css.slice(css.indexOf('@keyframes running-glyph'))
    expect(frames.match(/content: '/g)?.length).toBe(10)
  })
})
