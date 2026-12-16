import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taxCents } from '../src/tax.mjs'

test('regional rates', () => {
  assert.equal(taxCents(1000, 'CA'), 73)
  assert.equal(taxCents(1000, 'NY'), 40)
  assert.equal(taxCents(1000, 'OR'), 0)
  assert.throws(() => taxCents(1000, 'ZZ'))
})
