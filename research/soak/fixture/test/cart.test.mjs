import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createItem } from '../src/item.mjs'
import { Inventory } from '../src/inventory.mjs'
import { Cart } from '../src/cart.mjs'

function setup() {
  const inv = new Inventory()
  inv.add(createItem({ sku: 'PEN-0001', name: 'Pen', priceCents: 199, qty: 20 }))
  inv.add(createItem({ sku: 'INK-0001', name: 'Ink', priceCents: 1000, qty: 2 }))
  return { inv, cart: new Cart(inv) }
}

test('add accumulates and checks stock', () => {
  const { cart } = setup()
  cart.add('PEN-0001', 6)
  cart.add('pen-0001', 4)
  assert.equal(cart.subtotalCents(), 1891)
  assert.throws(() => cart.add('INK-0001', 3), /insufficient stock/)
  cart.add('INK-0001', 2)
  cart.remove('INK-0001')
  assert.equal(cart.subtotalCents(), 1891)
})

test('checkout applies discount before tax and decrements stock', () => {
  const { inv, cart } = setup()
  cart.add('PEN-0001', 10)
  cart.add('INK-0001', 1)
  assert.deepEqual(cart.checkout({ region: 'CA', code: 'SAVE10' }), { subtotal: 2891, discount: 289, tax: 189, total: 2791 })
  assert.equal(inv.get('PEN-0001').qty, 10)
  assert.equal(inv.get('INK-0001').qty, 1)
  assert.equal(cart.subtotalCents(), 0)
})
