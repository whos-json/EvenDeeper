import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createItem } from '../src/item.mjs'
import { Inventory } from '../src/inventory.mjs'
import { inventoryReport } from '../src/report.mjs'

test('report lines in sku order with total', () => {
  const inv = new Inventory()
  inv.add(createItem({ sku: 'ZED-0001', name: 'Zed', priceCents: 100, qty: 3 }))
  inv.add(createItem({ sku: 'ABC-0001', name: 'Abc', priceCents: 250, qty: 2 }))
  assert.equal(inventoryReport(inv), 'ABC-0001 Abc x2 $5.00\nZED-0001 Zed x3 $3.00\nTOTAL $8.00')
})
