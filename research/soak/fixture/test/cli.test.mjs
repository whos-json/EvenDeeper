import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createItem } from '../src/item.mjs'
import { Inventory } from '../src/inventory.mjs'
import { run } from '../src/cli.mjs'

test('commands', () => {
  const inv = new Inventory()
  inv.add(createItem({ sku: 'ABC-0001', name: 'Abc', priceCents: 250, qty: 2 }))
  assert.equal(run(['list'], inv), 'ABC-0001 Abc x2 $5.00\nTOTAL $5.00')
  assert.equal(run(['value'], inv), '$5.00')
  assert.equal(run(['stock', 'abc-0001'], inv), '2')
  assert.equal(run(['dance'], inv), 'unknown command: dance')
})
