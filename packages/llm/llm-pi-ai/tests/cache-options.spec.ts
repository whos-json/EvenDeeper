import { expect, it } from 'vitest'
import { cacheOptions } from '../src/cache-options.ts'

it('keeps cache settings route-specific and respects opt-outs', () => {
  expect(cacheOptions('anthropic-messages')).toEqual({ cacheRetention: 'short' })
  expect(cacheOptions('anthropic-messages','none')).toEqual({ cacheRetention: 'none' })
  expect(cacheOptions('anthropic-messages','long')).toEqual({ cacheRetention: 'long' })
  expect(cacheOptions('openai-completions')).toEqual({})
})
