import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createItem } from '../src/item.mjs'

test('createItem normalizes and freezes', () => {
  const item = createItem({ sku: 'abc-0001', name: 'Widget', priceCents: 250 })
  assert.deepEqual({ ...item }, { sku: 'ABC-0001', name: 'Widget', priceCents: 250, qty: 0 })
  assert.equal(Object.isFrozen(item), true)
})

test('createItem validates fields', () => {
  assert.throws(() => createItem({ sku: 'bad', name: 'x', priceCents: 1 }))
  assert.throws(() => createItem({ sku: 'ABC-0001', name: '  ', priceCents: 1 }))
  assert.throws(() => createItem({ sku: 'ABC-0001', name: 'x', priceCents: -1 }))
  assert.throws(() => createItem({ sku: 'ABC-0001', name: 'x', priceCents: 1.5 }))
  assert.throws(() => createItem({ sku: 'ABC-0001', name: 'x', priceCents: 1, qty: -2 }))
})
