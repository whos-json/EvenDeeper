import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createItem } from '../src/item.mjs'
import { Inventory } from '../src/inventory.mjs'

function stocked() {
  const inv = new Inventory()
  inv.add(createItem({ sku: 'ZED-0001', name: 'Zed', priceCents: 100, qty: 3 }))
  inv.add(createItem({ sku: 'ABC-0001', name: 'Abc', priceCents: 250, qty: 2 }))
  return inv
}

test('add, get and list sorted by sku', () => {
  const inv = stocked()
  assert.equal(inv.get('abc-0001').name, 'Abc')
  assert.equal(inv.get('QQQ-0000'), undefined)
  assert.deepEqual(inv.list().map(i => i.sku), ['ABC-0001', 'ZED-0001'])
  assert.throws(() => inv.add(createItem({ sku: 'ABC-0001', name: 'Dup', priceCents: 1 })))
})

test('adjust changes qty and refuses negative stock', () => {
  const inv = stocked()
  assert.equal(inv.adjust('ZED-0001', -2).qty, 1)
  assert.equal(inv.get('ZED-0001').qty, 1)
  assert.throws(() => inv.adjust('ZED-0001', -2))
  assert.throws(() => inv.adjust('NOP-0000', 1))
})

test('totalValueCents', () => {
  assert.equal(stocked().totalValueCents(), 800)
})
