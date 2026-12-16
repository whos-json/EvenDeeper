// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { defaults, installBehavior } from '../src/client/behavior.ts'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('restores preferences after reopening and removes presentation flags on disposal', () => {
  const first = installBehavior(window)
  expect(first.store.getSnapshot()).toEqual(defaults)
  first.set('duration', false)
  first.set('wrap', false)
  first.set('motion', true)
  first.dispose()
  expect(document.documentElement.hasAttribute('data-even-hide-duration')).toBe(false)
  const second = installBehavior(window)
  expect(second.store.getSnapshot()).toEqual({ ...defaults, duration: false, wrap: false, motion: true })
  for (const key of ['data-even-hide-duration', 'data-even-nowrap', 'data-even-reduce-motion']) {
    expect(document.documentElement.hasAttribute(key)).toBe(true)
  }
  expect(document.documentElement.hasAttribute('data-even-hide-thinking')).toBe(false)
  second.set('thinking', false)
  second.set('ctrlSend', true)
  expect(document.documentElement.hasAttribute('data-even-hide-thinking')).toBe(true)
  expect(document.documentElement.hasAttribute('data-even-ctrl-enter-send')).toBe(true)
  second.dispose()
  expect(document.documentElement.hasAttribute('data-even-ctrl-enter-send')).toBe(false)
})

it('ignores invalid storage and reports rejected saves without changing the view', () => {
  localStorage.setItem('evendeeper.behavior.v1', 'bad')
  const settings = installBehavior(window)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('write denied') })
  expect(() => settings.set('wrap', false)).toThrow('write denied')
  expect(settings.store.getSnapshot()).toEqual(defaults)
  settings.dispose()
})

it('plays a preview and chimes only on unfocused completions while enabled', () => {
  const play = vi.fn()
  vi.stubGlobal('AudioContext', class {
    currentTime = 1
    createOscillator() {
      return { frequency: { setValueAtTime: vi.fn() }, connect: () => ({ connect: vi.fn() }), start: play, stop: vi.fn() }
    }
    createGain() { return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } } }
    close() { return Promise.resolve() }
  })
  const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const settings = installBehavior(window)
  const finish = () => window.dispatchEvent(new Event('evendeeper:completed'))
  settings.set('chime', true)
  finish()
  expect(play).toHaveBeenCalledTimes(1)
  focused.mockReturnValue(false)
  finish()
  expect(play).toHaveBeenCalledTimes(2)
  settings.set('chime', false)
  finish()
  settings.dispose()
  finish()
  expect(play).toHaveBeenCalledTimes(2)
})
