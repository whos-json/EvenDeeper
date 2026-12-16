import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineTotal, bulkPrice } from '../src/pricing.mjs'

test('lineTotal', () => {
  assert.equal(lineTotal({ priceCents: 199 }, 3), 597)
})

test('bulkPrice tiers', () => {
  assert.equal(bulkPrice(199, 9), 1791)
  assert.equal(bulkPrice(199, 10), 1891)
  assert.equal(bulkPrice(199, 50), 8955)
  assert.equal(bulkPrice(333, 49), 15501)
})
