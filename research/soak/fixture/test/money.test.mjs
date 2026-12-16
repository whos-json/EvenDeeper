import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toCents, formatCents } from '../src/money.mjs'

test('toCents parses dollars and cents', () => {
  assert.equal(toCents('12.34'), 1234)
  assert.equal(toCents('$12.34'), 1234)
  assert.equal(toCents('5'), 500)
  assert.equal(toCents('$5'), 500)
  assert.equal(toCents('0.5'), 50)
})

test('toCents rejects malformed amounts', () => {
  for (const bad of ['', 'abc', '1.234', '$', '12.3.4']) assert.throws(() => toCents(bad), bad)
})

test('formatCents renders dollars', () => {
  assert.equal(formatCents(1234), '$12.34')
  assert.equal(formatCents(5), '$0.05')
  assert.equal(formatCents(0), '$0.00')
  assert.equal(formatCents(-105), '-$1.05')
})
