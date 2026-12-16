import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isValidSku, normalizeSku } from '../src/sku.mjs'

test('isValidSku', () => {
  assert.equal(isValidSku('ABC-1234'), true)
  assert.equal(isValidSku('abc-1234'), false)
  assert.equal(isValidSku('AB-1234'), false)
  assert.equal(isValidSku('ABC-123'), false)
  assert.equal(isValidSku('ABC1234'), false)
})

test('normalizeSku trims and uppercases', () => {
  assert.equal(normalizeSku('  abc-1234 '), 'ABC-1234')
  assert.throws(() => normalizeSku('nope'))
})
