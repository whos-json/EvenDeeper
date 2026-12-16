# soak-shop

A tiny inventory and checkout library. Ten ES modules under `src/`, each with a matching test in `test/`. Amounts are integer cents everywhere.

1. `src/money.mjs`: `toCents(text)` parses `"12.34"`, `"$12.34"`, `"5"` or `"$5"` into integer cents and throws for anything else (more than two decimals, letters, empty). `formatCents(cents)` renders `"$12.34"`, `"$0.05"`, and negatives as `"-$1.05"`.
2. `src/sku.mjs`: `isValidSku(text)` is true for three uppercase letters, a dash and four digits (`ABC-1234`). `normalizeSku(text)` trims and uppercases, then throws if the result is not valid.
3. `src/item.mjs`: `createItem({ sku, name, priceCents, qty = 0 })` normalizes the sku, requires a non-empty trimmed name, a non-negative integer price and a non-negative integer qty, and returns a frozen object `{ sku, name, priceCents, qty }`. Invalid input throws.
4. `src/inventory.mjs`: `class Inventory` with `add(item)` (throws on a duplicate sku), `get(sku)` (normalizes the sku, returns the item or `undefined`), `adjust(sku, delta)` (replaces the item with one whose qty changed by delta; throws if the sku is unknown or the qty would go below zero; returns the new item), `list()` (items sorted by sku) and `totalValueCents()` (sum of price times qty).
5. `src/pricing.mjs`: `lineTotal(item, qty)` is price times qty. `bulkPrice(priceCents, qty)` is the line total with 5% off from 10 units and 10% off from 50 units, rounded with `Math.round`.
6. `src/discounts.mjs`: `applyDiscount(totalCents, code)`: no code (undefined) returns the total, `SAVE10` returns `Math.round(totalCents * 0.9)`, `FLAT500` takes 500 off but never below zero, anything else throws `Error('unknown code')`.
7. `src/tax.mjs`: `taxCents(amountCents, region)` with rates CA 7.25%, NY 4%, OR 0%, rounded with `Math.round`; an unknown region throws.
8. `src/cart.mjs`: `class Cart` constructed with an `Inventory`. `add(sku, qty)` adds to the line for that sku and throws `Error('insufficient stock')` when the line would exceed stock; `remove(sku)` drops the line; `subtotalCents()` sums `bulkPrice` per line; `checkout({ region, code })` returns `{ subtotal, discount, tax, total }` where the discount applies before tax (`discount` is the amount taken off), then decrements stock for every line and empties the cart.
9. `src/report.mjs`: `inventoryReport(inventory)` returns one line per item in sku order, `"<sku> <name> x<qty> <value>"` with the value formatted by `formatCents`, then a final line `"TOTAL <value>"`, joined with `\n`.
10. `src/cli.mjs`: `run(argv, inventory)` where `argv` is an array of strings: `["list"]` returns the report, `["value"]` returns the formatted total value, `["stock", sku]` returns the qty as a string, anything else returns `"unknown command: <first arg>"`.

Run the tests with `node --test`.
