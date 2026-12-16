import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDiscount } from '../src/discounts.mjs'

test('codes', () => {
  assert.equal(applyDiscount(1000, undefined), 1000)
  assert.equal(applyDiscount(1005, 'SAVE10'), 905)
  assert.equal(applyDiscount(1000, 'FLAT500'), 500)
  assert.equal(applyDiscount(300, 'FLAT500'), 0)
  assert.throws(() => applyDiscount(1000, 'FREE'), /unknown code/)
})
